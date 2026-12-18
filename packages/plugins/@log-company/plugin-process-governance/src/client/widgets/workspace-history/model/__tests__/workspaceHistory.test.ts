/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { APIClient } from '@nocobase/client';
import { describe, expect, it, vi } from 'vitest';
import { loadWorkspaceHistory } from '../workspaceHistory';

function fixture(shipments: Array<{ id: string; shipment_number: number }>, shared = false) {
  const commands = {
    logistics_work_items: {
      list: vi.fn().mockResolvedValue({
        data: {
          data: shipments.flatMap((row) => [
            ...(shared ? [{ ...row, id: '8:' + row.id }] : []),
            { ...row, id: '7:' + row.id },
          ]),
          meta: {
            workspace: {
              trips: [
                {
                  runIds: shared ? ['7', '8'] : ['7'],
                  cardNumbers: { 13: 1, 28: 2 },
                  vehicles: [
                    { id: '7', run_number: 30, registration_number: 'А 317 КМ' },
                    ...(shared ? [{ id: '8', run_number: 31, registration_number: 'М 520 КМ' }] : []),
                  ],
                },
              ],
            },
          },
        },
      }),
    },
    'transport_runs.history': {
      list: vi.fn().mockResolvedValue({ data: { data: [{ id: '1', createdAt: '2026-11-18T10:00:00Z' }] } }),
    },
  };
  const perShipment = {
    '13': { list: vi.fn().mockResolvedValue({ data: { data: [{ id: '1', createdAt: '2026-11-19T10:00:00Z' }] } }) },
    '28': { list: vi.fn().mockResolvedValue({ data: { data: [{ id: '3', createdAt: '2026-11-17T10:00:00Z' }] } }) },
  };
  const resource = vi.fn((name: string, id?: string) =>
    name === 'shipments.history'
      ? perShipment[id as keyof typeof perShipment]
      : commands[name as keyof typeof commands],
  );
  return { api: { resource } as unknown as Pick<APIClient, 'resource'>, resource };
}

describe('Общая история процесса', () => {
  it('объединяет записи машины и доступных карточек ДТ по времени с указанием источника', async () => {
    const { api, resource } = fixture([
      { id: '13', shipment_number: 23 },
      { id: '28', shipment_number: 41 },
    ]);

    const entries = await loadWorkspaceHistory(api, '7');

    expect(resource).toHaveBeenCalledWith('transport_runs.history', '7');
    expect(resource).toHaveBeenCalledWith('shipments.history', '13');
    expect(resource).toHaveBeenCalledWith('shipments.history', '28');
    expect(entries.map(({ key, source }) => ({ key, source }))).toEqual([
      { key: 'shipment:1', source: 'Карточка ДТ №1' },
      { key: 'run:1', source: 'А 317 КМ' },
      { key: 'shipment:3', source: 'Карточка ДТ №2' },
    ]);
  });

  it('не запрашивает историю карточек ДТ, если доступных связанных карточек ДТ нет', async () => {
    const { api, resource } = fixture([]);

    expect(await loadWorkspaceHistory(api, '7')).toMatchObject([{ source: 'А 317 КМ' }]);
    expect(resource).not.toHaveBeenCalledWith('shipments.history', expect.anything());
  });
});

it('запрашивает историю общей карточки только раз и включает обе машины', async () => {
  const { api, resource } = fixture([{ id: '13', shipment_number: 23 }], true);
  const entries = await loadWorkspaceHistory(api, '7');
  expect(entries.map((entry) => entry.source).sort()).toEqual(['А 317 КМ', 'Карточка ДТ №1', 'М 520 КМ']);
  expect(resource.mock.calls.filter(([name]) => name === 'shipments.history')).toHaveLength(1);
  expect(await loadWorkspaceHistory(api, '8')).toEqual(entries);
});
