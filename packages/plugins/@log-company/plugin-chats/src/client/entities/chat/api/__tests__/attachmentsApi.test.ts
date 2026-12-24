/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { APIClient } from '@nocobase/client';
import { unzipSync } from 'fflate';
import { afterEach, expect, it, vi } from 'vitest';
import { downloadChatAttachments } from '../attachmentsApi';

function bytes(blob: Blob): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('keeps the contents of every attachment under distinct, Windows-compatible ZIP names', async () => {
  const names = [
    'CON.txt',
    '_con.TXT',
    'AUX.copy.pdf',
    'LPT¹.csv',
    'prn .xlsx',
    'NUL.docx',
    'com9.pdf',
    'COM10.txt',
    'отчёт.txt',
    'ОТЧЁТ.txt',
    '../file.txt',
  ];
  const files = names.map((fileName, i) => ({ id: String(i), fileName, size: 1, mimeType: 'text/plain' }));
  const request = vi.fn(async ({ params }) => {
    const data = new Blob([new Uint8Array([Number(params.attachmentId)])]);
    data.arrayBuffer = () => bytes(data);
    return { data };
  });
  const save = vi.fn((_blob: Blob) => 'blob:archive');
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL = save;
      static revokeObjectURL = vi.fn();
    },
  );
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
  vi.useFakeTimers({ toFake: ['setTimeout'] });
  await downloadChatAttachments({ request } as unknown as APIClient, files);
  expect(save).toHaveBeenCalledTimes(1);
  const archive = unzipSync(new Uint8Array(await bytes(save.mock.calls[0][0])));
  expect(Object.keys(archive)).toEqual([
    '_CON.txt',
    '_con (2).TXT',
    '_AUX.copy.pdf',
    '_LPT1.csv',
    '_prn .xlsx',
    '_NUL.docx',
    '_com9.pdf',
    'COM10.txt',
    'отчёт.txt',
    'ОТЧЁТ (2).txt',
    '_file.txt',
  ]);
  expect(Object.values(archive).map((value) => [...value])).toEqual(files.map((_, i) => [i]));
  vi.runOnlyPendingTimers();
});
