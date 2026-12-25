/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { describe, expect, it, vi } from 'vitest';
import { ForwardDiscussion, type ForwardPorts } from '../ForwardDiscussion';

const selection = { kind: 'process' as const, id: '5', ownerId: '7' };
const input = { ...selection, requestId: 'a'.repeat(32), chatId: '71', version: 'c'.repeat(64) };
const source = { kind: 'run' as const, id: '5' };
function fixture() {
  const tx = Symbol();
  const read = vi.fn().mockResolvedValue({ ...source, text: 'Из БД', version: input.version });
  const write = vi.fn().mockResolvedValue('ok');
  const list = vi.fn().mockResolvedValue([{ ...source, messageId: '9' }]);
  const details = vi.fn().mockResolvedValue([{ ...source, label: 'Процесс №7' }]);
  const open = vi.fn().mockResolvedValue('/admin/local');
  const ports: ForwardPorts<symbol> = { transaction: (work) => work(tx), read, write, list, details, open };
  return { read, write, details, list, open, tx, service: new ForwardDiscussion(ports, '11') };
}

describe('Передача текста между модулями', () => {
  it('принимает только серверный текст и проверяет его версию в той же транзакции', async () => {
    const { service, read, write, tx } = fixture();
    expect(await service.preview(selection)).toEqual({ text: 'Из БД', version: input.version });
    const forged = { ...input, text: 'Подмена', actorId: '1', attachments: [10] };
    expect(await service.send(forged)).toBe('ok');
    expect(read).toHaveBeenLastCalledWith(forged, tx);
    expect(write).toHaveBeenCalledWith(
      { source, actorId: '11', text: 'Из БД', version: input.version, chatId: '71', requestId: input.requestId },
      tx,
    );
    expect(await service.send({ ...input, version: 'other' })).toBe('changed');
    read.mockResolvedValue(undefined);
    expect(await service.send(input)).toBe('denied');
    expect(write).toHaveBeenCalledOnce();
  });

  it('группирует источники, проверяет права повторно и не передаёт идентификаторы клиенту', async () => {
    const { service, list, details, open } = fixture();
    list.mockResolvedValue([
      { ...source, messageId: '9' },
      { ...source, kind: 'shipment', messageId: '8' },
    ]);
    const page = await service.details('71', ['9', '8']);
    expect([...page]).toEqual([['9', { label: 'Процесс №7' }]]);
    expect(details).toHaveBeenCalledOnce();
    details.mockResolvedValue([]);
    expect((await service.details('71', ['9'])).size).toBe(0);
    list.mockResolvedValue([]);
    expect(await service.open('71', '9')).toBeUndefined();
    expect(open).not.toHaveBeenCalled();
  });
});
