/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { setImmediate } from 'node:timers/promises';
import * as zlib from 'node:zlib';
import type { ArchiveEntry } from '../../application/PrepareDocumentArchive';
import type { ArchiveFile } from '../../application/ReadDocumentArchive';
import { ProcessDocumentsError } from '../../domain/documents/DocumentErrors';
import { dosTimestamp, zipDescriptor, zipEnd, zipHeader, type ZipRecord } from './zip64';

// Node 22 supplies the native CRC. Older Node versions supported by NocoBase
// use the same incremental CRC-32 polynomial for ZIP entries.
const runtime: { crc32?: (chunk: Uint8Array, previous: number) => number } & typeof zlib = zlib;
const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
  return value;
});
const crc32 =
  runtime.crc32 ??
  ((chunk: Uint8Array, previous: number) => {
    let value = ~previous;
    for (const byte of chunk) value = (value >>> 8) ^ crcTable[(value ^ byte) & 255];
    return ~value >>> 0;
  });

const changedSize = 'Размер документа изменился.';

async function openFile(file: ArchiveFile, signal: AbortSignal) {
  const { content, size,modified } = await file.open();
  if (!(content instanceof Uint8Array || content instanceof Readable)) {
    throw new Error('Не удалось прочитать документ для архива.');
  }
  const expected = file.size ?? size;
  if (signal.aborted || (size != null && Number(size) !== Number(expected)) ||
     (file.version!=null && modified!=null && new Date(modified).getTime()!==file.version)) {
    if (content instanceof Readable) content.destroy();
    signal.throwIfAborted();
    throw new Error(changedSize);
  }
  return { source: content instanceof Readable ? content : Readable.from([content]), expected };
}

async function* compress(
  entry: ZipRecord,
  opened: Awaited<ReturnType<typeof openFile>>,
  timestamp: number,
  signal: AbortSignal,
) {
  const { source, expected } = opened;
  const tally = new Transform({
    writableObjectMode: true,
    writableHighWaterMark: 1,
    transform(chunk: unknown, _encoding, callback) {
      if (!(chunk instanceof Uint8Array)) return callback(new Error('Некорректное содержимое документа.'));
      entry.size += chunk.length;
      if (expected != null && entry.size > Number(expected)) return callback(new Error(changedSize));
      entry.crc = crc32(chunk, entry.crc);
      callback(null, chunk);
    },
  });
  const deflater = zlib.createDeflateRaw({ level: 1 });
  // Attach error handling before yielding. The client can pause at any chunk.
  const pumping = pipeline(source, tally, deflater, { signal }).catch((cause: unknown) =>
    cause instanceof Error ? cause : new Error('Не удалось прочитать документ для архива.'),
  );
  try {
    yield zipHeader(entry, timestamp, false);
    for await (const chunk of deflater) {
      entry.compressed += chunk.length;
      yield chunk as Buffer;
    }
    const error = await pumping;
    if (error) throw error;
    if (expected != null && entry.size !== Number(expected)) throw new Error(changedSize);
    yield zipDescriptor(entry);
  } finally {
    source.destroy();
    deflater.destroy();
    await pumping;
  }
}

async function* zipChunks(entries: Iterable<ArchiveEntry>, signal: AbortSignal, onSkipped?: (path: string) => void) {
  const timestamp = dosTimestamp(new Date());
  const directory: ZipRecord[] = [];
  let offset = 0;
  let processed = 0;
  for (const { path, file } of entries) {
    if (++processed % 512 === 0) await setImmediate();
    signal.throwIfAborted();
    const entry: ZipRecord = { path, offset, crc: 0, size: 0, compressed: 0 };
    if (file) {
      let opened: Awaited<ReturnType<typeof openFile>>;
      try {
        opened = await openFile(file, signal);
      } catch (error) {
        signal.throwIfAborted();
        if (!onSkipped) throw error;
        onSkipped(path);
        continue;
      }
      // Once the local header is sent, any error must interrupt the download.
      for await (const chunk of compress(entry, opened, timestamp, signal)) {
        offset += chunk.length;
        yield chunk;
      }
    } else {
      const header = zipHeader(entry, timestamp, false);
      offset += header.length;
      yield header;
    }
    directory.push(entry);
  }
  if (!directory.length) {
    throw new ProcessDocumentsError(
      'DOCUMENT_ACCESS_CONFLICT',
      'Все выбранные документы изменились или недоступны. Обновите список файлов.',
    );
  }

  // Retain only per-entry counters and existing path references. Emit the
  // directory record by record so a slow client also limits finalization.
  const directoryOffset = offset;
  for (const [index, entry] of directory.entries()) {
    if (index % 512 === 0) await setImmediate();
    signal.throwIfAborted();
    const header = zipHeader(entry, timestamp, true);
    offset += header.length;
    yield header;
  }
  yield zipEnd(directory.length, directoryOffset, offset - directoryOffset);
}

export function documentZip(
  entries: Iterable<ArchiveEntry>,
  signal: AbortSignal = new AbortController().signal,
  onSkipped?: (path: string) => void,
): Readable {
  return Readable.from(zipChunks(entries, signal, onSkipped), { objectMode: false, signal });
}
