/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Context, Next } from '@nocobase/actions';
import type { Plugin } from '@nocobase/server';
import { describe, expect, it, vi } from 'vitest';
import { ReadProcessReport } from '../../../application/logistics/ReadProcessReport';
import { ProcessReportsController } from '../ProcessReportsController';

const selection = { previousStart: '2026-11-01', start: '2026-12-01', end: '2026-12-31' };
function setup() {
  const define = vi.fn();
  const plugin = { app: { resourceManager: { define }, logger: { error: vi.fn() } } } as unknown as Plugin;
  const read = vi.fn().mockResolvedValue({ managers: [], lines: [] });
  new ProcessReportsController(plugin, new ReadProcessReport({ read })).register();
  const overview: (context: Context, next: Next) => Promise<void> = define.mock.calls[0][0].actions.overview;
  const context = {
    state: { currentUser: { id: 18 }, currentRole: 'root', currentRoles: ['root'] },
    method: 'GET',
    action: { params: { ...selection } },
    can: vi.fn(() => ({ role: 'root' })),
    set: vi.fn(),
    throw(status: number, message: string) {
      throw Object.assign(new Error(message), { status });
    },
  } as unknown as Context;
  return { context, read, request: () => overview(context, vi.fn()) };
}

describe('processReports:overview', () => {
  it('требует вход, активную роль root и полное чтение источников', async () => {
    const { context, read, request } = setup();
    context.state.currentRole = 'member';
    await expect(request()).rejects.toMatchObject({ status: 403 });
    context.state.currentRole = 'root';
    context.can = vi.fn(() => ({ role: 'root', params: { fields: ['id'] } }));
    await expect(request()).rejects.toMatchObject({ status: 403 });
    context.state.currentUser = null;
    await expect(request()).rejects.toMatchObject({ status: 401 });
    expect(read).not.toHaveBeenCalled();
  });

  it('передаёт точные идентификаторы и не кэширует ответ', async () => {
    const { context, read, request } = setup();
    context.state.currentRole = '__union__';
    context.action.params.managerIds = '901234567890123456,unassigned,901234567890123456';
    await request();
    expect(read).toHaveBeenCalledWith({ ...selection, managerIds: ['901234567890123456', 'unassigned'] });
    expect(context.body).toEqual({ managers: [], groups: [], current: [], previous: [], undatedProcesses: 0 });
    expect(context.set).toHaveBeenCalledWith('Cache-Control', 'private, no-store');
  });

  it.each([
    { start: '2026-02-29' },
    { start: '2026-12-32' },
    { previousStart: selection.start },
    { end: '2026-11-30' },
    { managerIds: '1,,2' },
    { managerIds: '1,invalid' },
    { managerIds: ['1'] },
    { managerIds: '1,'.repeat(200) + '2' },
  ])('отклоняет некорректный запрос %o', async (params) => {
    const { context, read, request } = setup();
    Object.assign(context.action.params, params);
    await expect(request()).rejects.toMatchObject({ status: 400 });
    expect(read).not.toHaveBeenCalled();
  });

  it('не принимает запись и не возвращает текст исключения', async () => {
    const { context, read, request } = setup();
    context.method = 'POST';
    await expect(request()).rejects.toMatchObject({ status: 405 });
    expect(read).not.toHaveBeenCalled();
    context.method = 'GET';
    read.mockRejectedValue(new Error('DB error'));
    await expect(request()).rejects.toMatchObject({ status: 500, message: 'Не удалось получить данные отчёта.' });
  });
});
