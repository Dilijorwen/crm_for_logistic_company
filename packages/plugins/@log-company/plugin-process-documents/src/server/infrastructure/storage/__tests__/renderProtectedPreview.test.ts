/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { describe, expect, it } from 'vitest';
import { Readable } from 'node:stream';
import { zipSync, strToU8 } from 'fflate';
import { write, utils } from 'xlsx';
import { createCanvas } from '@napi-rs/canvas';
import { renderProtectedPreview } from '../renderProtectedPreview';

describe('Предпросмотр без выдачи оригинала', () => {
  it('показывает текст документа без вложенных объектов и служебных данных', async () => {
    const data = zipSync({
      'word/document.xml': strToU8('<doc><p>Договор</p></doc>'),
      'secret.bin': strToU8('private'),
    });
    const result = await renderProtectedPreview({ filename: 'file.docx', content: Readable.from([data]) });
    expect(result).toEqual({ kind: 'text', text: 'Договор\n', limited: false });
  });
  it('отдаёт изображение страницы PDF вместо PDF и отклоняет подмену расширения', async () => {
    const content = Buffer.from(
      '%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 125 100] /Resources << >> >>\nendobj\ntrailer\n<< /Root 1 0 R /Size 4 >>\n%%EOF',
    );
    const result = await renderProtectedPreview({ filename: 'test.pdf', content });
    expect(result).toMatchObject({ kind: 'pages', pages: [expect.stringMatching(/^data:image\/jpeg;base64,/)] });
    expect(await renderProtectedPreview({ filename: 'test.pdf', content: Buffer.from('bad') })).toEqual({
      kind: 'unsupported',
    });
  });
  it('выводит только первый лист таблицы и отмечает ограничение', async () => {
    const book = utils.book_new();
    utils.book_append_sheet(book, utils.aoa_to_sheet([['Цена', 100]]), 'Лист 1');
    utils.book_append_sheet(book, utils.aoa_to_sheet([['Другое']]), 'Лист 2');
    const content = write(book, { bookType: 'xlsx', type: 'buffer' });
    expect(await renderProtectedPreview({ filename: 'file.xlsx', content })).toEqual({
      kind: 'table',
      sheets: [{ name: 'Лист 1', rows: [['Цена', '100']], limited: true }],
    });
  });
  it('перекодирует снимок и ограничивает размер входного потока', async () => {
    const content = createCanvas(8, 8).toBuffer('image/png');
    expect(await renderProtectedPreview({ filename: 'test.png', content })).toMatchObject({
      kind: 'pages',
      pages: [expect.stringMatching(/^data:image\/jpeg;base64,/)],
    });
    const stream = Readable.from([Buffer.alloc(20 * 1024 * 1024), Buffer.from('x')]);
    await expect(renderProtectedPreview({ filename: 'test.txt', content: stream })).rejects.toMatchObject({
      code: 'INVALID_DOCUMENT_SCOPE',
    });
    expect(stream.destroyed).toBe(true);
  });
});
