/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { once } from 'node:events';
import { Readable } from 'node:stream';
import { setImmediate } from 'node:timers/promises';
import { unzipSync } from 'fflate';
import { expect, it, vi } from 'vitest';
import type { ArchiveEntry } from '../../../application/PrepareDocumentArchive';
import type { ArchiveFile } from '../../../application/ReadDocumentArchive';
import { documentZip } from '../documentZip';
import { zipEnd, zipHeader } from '../zip64';

function file(path: string, open: ArchiveFile['open'], size?: number): ArchiveEntry {
  return { path, file: { kind: 'file', title: path, id: path, canDownload: true, open, size } };
}

async function collect(stream: Readable) {
  const buffers: Buffer[] = [];
  for await (const part of stream) buffers.push(part);
  return Buffer.concat(buffers);
}

it('сохраняет пустые папки, UTF-8 и записывает CRC-32 по всем фрагментам', async () => {
  const zip = await collect(
    documentZip([
      file('Фирма/Акт №3.txt', async () => ({ content: Readable.from([Buffer.from('1234'), Buffer.from('56789')]) })),
      { path: 'Фирма/Пустая/' },
    ]),
  );
  const result = unzipSync(zip);
  expect(Object.keys(result)).toEqual(['Фирма/Акт №3.txt', 'Фирма/Пустая/']);
  expect(Buffer.from(result['Фирма/Акт №3.txt']).toString()).toBe('123456789');
  const end = zip.length - 98;
  expect(zip.readUInt32LE(end)).toBe(0x06064b50);
  const central = Number(zip.readBigUInt64LE(end + 48));
  expect(zip.readUInt32LE(central)).toBe(0x02014b50);
  expect(zip.readUInt32LE(central + 16)).toBe(0xcbf43926);
});

it('не обрезает размер и смещение файла за границей 4 ГиБ', () => {
  const offset = 5 * 1024 ** 3;
  const size = 20 * 1024 ** 3;
  const header = zipHeader({ path: 'данные.bin', offset, size, compressed: 42, crc: 0 }, 0, true);
  expect(header.readBigUInt64LE(header.length - 24)).toBe(BigInt(size));
  expect(header.readBigUInt64LE(header.length - 8)).toBe(BigInt(offset));
  const end = zipEnd(65537, offset, header.length);
  expect(end.readBigUInt64LE(32)).toBe(BigInt(65537));
  expect(end.readBigUInt64LE(48)).toBe(BigInt(offset));
  expect(end.readBigUInt64LE(64)).toBe(BigInt(offset + header.length));
});

it('не обходит всё дерево до запроса следующих данных потребителем', async () => {
  let produced = 0;
  function* folders() {
    for (let i = 0; i < 10000; i++) {
      produced += 1;
      yield { path: 'Архив/' + i + '/' };
    }
  }
  const stream = documentZip(folders());
  await once(stream, 'readable');
  await setImmediate();
  expect(produced).toBeGreaterThan(0);
  expect(produced).toBeLessThan(10000);
  stream.destroy();
  await once(stream, 'close');
});

it('до отправки заголовка пропускает недоступный и изменившийся файлы и закрывает их источники', async () => {
  const skipped = vi.fn();
  const changed = Readable.from([Buffer.from('abc')]);
  const zip = await collect(
    documentZip(
      [
        file('недоступный.txt', async () => {
          throw new Error('недоступно');
        }),
        file('изменённый.txt', async () => ({ content: changed, size: 3 }), 2),
        file('доступный.txt', async () => ({ content: Buffer.from('ok') }), 2),
      ],
      undefined,
      skipped,
    ),
  );
  expect(changed.destroyed).toBe(true);
  expect(skipped.mock.calls).toEqual([['недоступный.txt'], ['изменённый.txt']]);
  expect(Object.keys(unzipSync(zip))).toEqual(['доступный.txt']);
  expect(zip.includes(Buffer.from('изменённый.txt'))).toBe(false);
});

it('не отправляет пустой ZIP при пропуске всех документов', async () => {
  const entries = [file('изменённый.txt', async () => ({ content: Buffer.from('a'), size: 1 }), 10)];
  const skipped = vi.fn();
  await expect(collect(documentZip(entries, undefined, skipped))).rejects.toMatchObject({
    code: 'DOCUMENT_ACCESS_CONFLICT',
  });
  expect(skipped).toHaveBeenCalledWith('изменённый.txt');
  await expect(collect(documentZip(entries))).rejects.toThrow('Размер документа изменился');
});

it('прерывает выдачу при обрыве потока после отправки заголовка', async () => {
  const skipped = vi.fn();
  const remaining = vi.fn();
  async function* interrupted() {
    yield Buffer.from('abc');
    throw new Error('Обрыв чтения');
  }
  const source = Readable.from(interrupted());
  const zip = documentZip(
    [file('а.txt', async () => ({ content: source })), file('б.txt', remaining)],
    undefined,
    skipped,
  );
  await expect(collect(zip)).rejects.toThrow('Обрыв чтения');
  expect(source.destroyed).toBe(true);
  expect(skipped).not.toHaveBeenCalled();
  expect(remaining).not.toHaveBeenCalled();
});

it('не пропускает отмену как ошибку открытия и закрывает поздно открытый источник', async () => {
  const skipped = vi.fn();
  const controller = new AbortController();
  const source = Readable.from([Buffer.from('abc')]);
  const zip = documentZip(
    [
      file('акт.txt', async () => {
        controller.abort();
        return { content: source };
      }),
    ],
    controller.signal,
    skipped,
  );
  await expect(collect(zip)).rejects.toMatchObject({ name: 'AbortError' });
  await setImmediate();
  expect(source.destroyed).toBe(true);
  expect(skipped).not.toHaveBeenCalled();
});
