/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { S3Client, UploadPartCommand } from '@aws-sdk/client-s3';
import { mkdtemp, rm, writeFile, truncate } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it, expect, vi } from 'vitest';
import { MinioObjectClient } from '../MinioObjectClient';

it.each([true, false])(
  'передаёт большой файл по частям и завершает или отменяет загрузку при ошибке %s',
  async (fail) => {
    const dir = await mkdtemp(join(tmpdir(), 'crm-part-'));
    const storage = new MinioObjectClient({
      bucket: 'test',
      endpoint: 'http://127.0.0.1',
      accessKey: '',
      secretKey: '',
      region: 'local',
    });
    const requests: string[] = [];
    const lengths: number[] = [];
    const send = vi.spyOn(S3Client.prototype, 'send').mockImplementation(async (command: unknown) => {
      if (!(command instanceof Object)) throw new Error('Нет команды');
      requests.push(command.constructor.name);
      if (command instanceof UploadPartCommand) {
        const { Body, ContentLength } = command.input;
        if (fail && lengths.length) throw new Error('storage offline');
        let length = 0;
        for await (const part of Body as AsyncIterable<Uint8Array>) length += part.byteLength;
        expect(length).toBe(ContentLength);
        lengths.push(length);
        return { ETag: String(length) };
      }
      return { UploadId: 'temporary' };
    });
    try {
      const filePath = join(dir, 'large.pdf');
      const size = 64 * 1024 ** 2 + 1;
      await writeFile(filePath, '%PDF-1.4');
      await truncate(filePath, size);
      const transfer = storage.putObject({ key: 'main/docs/test.pdf', filePath, size, createOnly: true });
      if (fail) await expect(transfer).rejects.toThrow('storage offline');
      else await transfer;
      expect(requests).toEqual([
        'CreateMultipartUploadCommand',
        'UploadPartCommand',
        'UploadPartCommand',
        fail ? 'AbortMultipartUploadCommand' : 'CompleteMultipartUploadCommand',
      ]);
      expect(lengths).toEqual(fail ? [size - 1] : [size - 1, 1]);
    } finally {
      send.mockRestore();
      await rm(dir, { force: true, recursive: true });
    }
  },
);
