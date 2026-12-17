/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { createRequire } from 'node:module';
import { Readable } from 'node:stream';
import { unzipSync, strFromU8 } from 'fflate';
import { SaxesParser } from 'saxes';
import { read, utils } from 'xlsx';
import type { ProtectedPreview } from '../../../contracts/protectedPreview';
import { ProcessDocumentsError } from '../../domain/documents/DocumentErrors';

const maxBytes = 20 * 1024 * 1024;
const maxOutput = 128 * 1024;
const maxPages = 12;
const maxPixels = 20_000_000;
const loadModule = createRequire(__filename);

async function bytes(content: unknown) {
  if (Buffer.isBuffer(content) && content.length <= maxBytes) return content;
  if (content instanceof Readable) {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const part of content) {
      const chunk = Buffer.from(part);
      size += chunk.length;
      if (size > maxBytes) throw new RangeError();
      chunks.push(chunk);
    }
    return Buffer.concat(chunks, size);
  }
  throw new RangeError();
}

async function pages(data: Buffer, pdf: boolean): Promise<ProtectedPreview> {
  const { createCanvas, loadImage } = loadModule('@napi-rs/canvas') as typeof import('@napi-rs/canvas');
  if (!pdf) {
    const magic = data.subarray(0, 4).toString('hex');
    if (
      !['89504e47', '47494638', '52494646'].includes(magic) &&
      !magic.startsWith('ffd8ff') &&
      !magic.startsWith('424d')
    )
      return { kind: 'unsupported' };
    const image = await loadImage(data);
    if (!image.width || !image.height || image.width * image.height > maxPixels) throw new RangeError();
    const scale = Math.min(1, 1600 / Math.max(image.width, image.height));
    const canvas = createCanvas(Math.ceil(image.width * scale), Math.ceil(image.height * scale));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    return { kind: 'pages', pages: [canvas.toDataURL('image/jpeg', 0.85)], limited: false };
  }
  if (!data.subarray(0, 5).equals(Buffer.from('%PDF-'))) return { kind: 'unsupported' };
  const { getDocument } = loadModule('pdfjs-dist/legacy/build/pdf.mjs') as typeof import('pdfjs-dist');
  const task = getDocument({
    data: new Uint8Array(data),
    isEvalSupported: false,
    maxImageSize: maxPixels,
    useSystemFonts: true,
    verbosity: 0,
  });
  try {
    const doc = await task.promise;
    const pages: string[] = [];
    for (let i = 1; i <= Math.min(doc.numPages, maxPages); i++) {
      const page = await doc.getPage(i);
      const { width, height } = page.getViewport({ scale: 1 });
      if (!Number.isFinite(width + height) || Math.min(width, height) <= 0) throw new RangeError();
      const viewport = page.getViewport({ scale: Math.min(2, 1600 / Math.max(width, height)) });
      const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
      await page.render({ canvas: canvas as unknown as HTMLCanvasElement, viewport }).promise;
      pages.push(canvas.toDataURL('image/jpeg', 0.82));
      page.cleanup();
    }
    return { kind: 'pages', pages, limited: doc.numPages > pages.length };
  } finally {
    await task.destroy();
  }
}

function officeText(files: Record<string, Uint8Array>): ProtectedPreview {
  let text = '';
  for (const name of Object.keys(files).sort((a, b) => a.localeCompare(b, 'ru', { numeric: true }))) {
    const parser = new SaxesParser();
    parser.on('doctype', () => {
      throw new RangeError();
    });
    parser.on('text', (part) => {
      if (text.length <= maxOutput) text += part;
    });
    parser.on('closetag', (tag) => {
      if (/(^|:)p$/.test(tag.name) && text.length <= maxOutput) text += '\n';
    });
    parser.write(strFromU8(files[name])).close();
    if (text.length > maxOutput) break;
  }
  return { kind: 'text', text: text.slice(0, maxOutput), limited: text.length > maxOutput };
}

async function preview(filename: string, data: Buffer): Promise<ProtectedPreview> {
  const ext = /\.([a-z0-9]+)$/i.exec(filename)?.[1].toLowerCase() ?? '';
  if (['pdf', 'png', 'jpg', 'jpeg', 'gif', 'bmp', 'webp'].includes(ext)) return pages(data, ext === 'pdf');
  if (['txt', 'log', 'xml', 'json', 'md', 'rtf', 'html', 'svg', 'csv'].includes(ext)) {
    return { kind: 'text', text: data.subarray(0, maxOutput).toString('utf8'), limited: data.length > maxOutput };
  }
  const zipped = data[0] === 80 && data[1] === 75;
  if (zipped) {
    const entries: string[] = [];
    let total = 0;
    const office = ['docx', 'pptx', 'odt'].includes(ext);
    const files = unzipSync(data, {
      filter: (entry) => {
        if (entries.length < 501) entries.push(entry.name);
        total += entry.originalSize;
        if (total > 64 * 1024 * 1024) throw new RangeError();
        return office && /^(word\/document|content|ppt\/slides\/slide\d+)\.xml$/.test(entry.name);
      },
    });
    if (ext === 'zip')
      return {
        kind: 'text',
        text: entries.slice(0, 500).join('\n').slice(0, maxOutput),
        limited: entries.length > 500,
      };
    if (office) return officeText(files);
  }
  if (['xlsx', 'xls', 'ods'].includes(ext)) {
    if (!zipped && (ext !== 'xls' || data.subarray(0, 8).toString('hex') !== 'd0cf11e0a1b11ae1'))
      return { kind: 'unsupported' };
    const book = read(data, { type: 'buffer', sheetRows: 501, sheets: 0, cellHTML: false, cellFormula: false });
    const name = book.SheetNames[0];
    const sheet = book.Sheets[name];
    if (!sheet?.['!ref']) return { kind: 'unsupported' };
    const range = utils.decode_range(sheet['!ref']);
    const end = Math.min(range.e.r, range.s.r + 499);
    const last = Math.min(range.e.c, range.s.c + 63);
    const rows: string[][] = [];
    let length = 0;
    for (let r = range.s.r; r <= end && length < maxOutput; r++) {
      const line: string[] = [];
      for (let c = range.s.c; c <= last; c++) {
        const cell = sheet[utils.encode_cell({ r, c })];
        const value = cell ? utils.format_cell(cell).slice(0, 500) : '';
        length += value.length;
        line.push(value);
      }
      rows.push(line);
    }
    return {
      kind: 'table',
      sheets: [
        {
          name,
          rows,
          limited:
            !!sheet['!fullref'] ||
            length >= maxOutput ||
            last < range.e.c ||
            book.SheetNames.length > 1 ||
            end < range.e.r,
        },
      ],
    };
  }
  return { kind: 'unsupported' };
}

export async function renderProtectedPreview(file: { filename: string; content: unknown }): Promise<ProtectedPreview> {
  try {
    return await preview(file.filename, await bytes(file.content));
  } catch {
    throw new ProcessDocumentsError('INVALID_DOCUMENT_SCOPE', 'Не удалось подготовить предпросмотр документа.');
  }
}
