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
import { WorkspaceDiscussionApi } from '../WorkspaceDiscussionApi';

function fixture(deniedRun?: string, reexport = false, processNumber?: number) {
  const runs = [
    ['11', 101],
    ['22', 102],
    ['33', 103],
  ].map(([id, run_number]) => ({ id, run_number, registration_number: 'А' + run_number + 'ВС' }));
  const shipments = [
    { id: '41', shipment_number: 201 },
    { id: '42', shipment_number: 202 },
  ];
  const response = (data: unknown) => ({ data: { data } });
  const denied = { response: { status: 403 } };
  const create = vi.fn();
  const api = {
    request: vi.fn(async ({ params }: { params: { runId: string; runIds?: string; includeProcess?: boolean } }) => {
      const ids = params.runIds?.split(',') ?? [params.runId];
      if (deniedRun && ids.includes(deniedRun)) throw denied;
      return response([
        ...ids.map((runId) => ({
          id: runId === '22' ? '2' : runId === '11' ? '1' : '3',
          runId,
          createdAt: '2026-11-20T10:00:00Z',
        })),
        ...(params.includeProcess && processNumber
          ? [{ id: '56', createdAt: '2026-11-21T10:00:00Z', processNumber }]
          : []),
      ]);
    }),
    resource: vi.fn((name: string, id?: string) => ({
      create,
      get: async ({ filterByTk }: { filterByTk: string }) =>
        response(
          name === 'transport_runs'
            ? runs.find((row) => row.id === filterByTk)
            : shipments.find((row) => row.id === filterByTk),
        ),
      list: async () => {
        if (name === 'logistics_work_items') {
          const vehicles = (reexport ? runs : runs.slice(0, 2)).map((row) => ({
            ...row,
            shipmentIds: row.id === '22' ? ['41', '42'] : ['41'],
          }));
          return {
            data: {
              meta: {
                workspace: {
                  trips: [
                    { vehicles, cardNumbers: { '41': 1, '42': 2 }, runIds: vehicles.map((row) => String(row.id)) },
                  ],
                },
              },
            },
          };
        }
        if (name === 'shipment_comments')
          return response(shipments.map(({ id }) => ({ id, shipment_id: id, createdAt: '2026-11-20T12:00:00Z' })));
        if (name === 'transport_runs.shipments') return response(id === '22' ? shipments : [shipments[0]]);
        if (name === 'shipments.runs') return response(id === '41' ? runs.slice(0, 2) : [runs[1]]);
        if (name === 'shipments.comments') return response([{ id, createdAt: '2026-11-20T12:00:00Z' }]);
        throw new Error('Unexpected discussion source');
      },
    })),
  };
  return { discussion: new WorkspaceDiscussionApi(api as unknown as APIClient), api, create };
}

describe('Общее обсуждение связанных машин и поставок', () => {
  it('показывает одну ленту из обеих машин и из поставки без дублирования общей поставки', async () => {
    const { discussion } = fixture();
    const first = await discussion.list('run', '11', 1, 50);
    const second = await discussion.list('run', '22', 1, 50);
    const shipment = await discussion.list('shipment', '41', 1, 50);
    expect(first.data.map(({ messageKey, source }) => ({ messageKey, source }))).toEqual([
      { messageKey: 'shipment:42', source: 'Карточка ДТ №2' },
      { messageKey: 'shipment:41', source: 'Карточка ДТ №1' },
      { messageKey: 'run:2', source: 'ТС А102ВС' },
      { messageKey: 'run:1', source: 'ТС А101ВС' },
    ]);
    expect(first.scopeKey).toBe(
      JSON.stringify([
        JSON.stringify([
          ['11', '22'],
          ['41', '42'],
        ]),
        ['run:11', 'run:22', 'shipment:41', 'shipment:42'],
      ]),
    );
    expect(second).toEqual(first);
    expect(shipment).toEqual(first);
  });

  it('учитывает права удаления и в отдельной карточке, и в нескольких карточках ДТ', async () => {
    const list = vi.fn().mockResolvedValue({
      data: {
        data: [{ id: '42' }, { id: '43', canDestroy: true }],
        meta: { count: 2, allowedActions: { destroy: [42] } },
      },
    });
    const resource = vi.fn(() => ({ list }));
    const discussion = new WorkspaceDiscussionApi({ resource } as unknown as APIClient);
    for (const keys of [['41'], ['41', '42']]) {
      const result = await discussion.shipmentComments(keys, 50);
      expect(result.data.map((item) => item.canDestroy)).toEqual([true, false]);
    }
    expect(resource).toHaveBeenNthCalledWith(1, 'shipments.comments', '41');
    expect(resource).toHaveBeenNthCalledWith(2, 'shipment_comments');
    expect(list).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ filter: { shipment_id: { $in: ['41', '42'] } } }),
      { skipNotify: true },
    );
  });

  it('различает одинаковые номера комментариев машины и поставки', async () => {
    const destroy = vi.fn();
    const api = { request: vi.fn(), resource: vi.fn(() => ({ destroy })) };
    const discussion = new WorkspaceDiscussionApi(api as unknown as APIClient);
    await discussion.remove({ id: '42', runId: '11' });
    expect(api.request).toHaveBeenCalledWith(
      expect.objectContaining({ url: 'workspaceRunDiscussion:destroy', params: { runId: '11', filterByTk: '42' } }),
    );
    expect(destroy).not.toHaveBeenCalled();
    await discussion.remove({ id: '42' });
    expect(api.resource).toHaveBeenCalledWith('shipment_comments');
    expect(destroy).toHaveBeenCalledWith({ filterByTk: '42' });
  });

  it('не показывает сообщения из недоступного обсуждения', async () => {
    const { discussion } = fixture('22');
    const page = await discussion.list('run', '11', 1, 50);
    expect(page.data.map(({ source }) => source)).not.toContain('ТС А102ВС');
    expect(page.meta.count).toBe(3);
  });

  it('сохраняет общую переписку при отказе в доступе к первому ТС', async () => {
    const { discussion } = fixture('11', false, 7);
    const page = await discussion.list('run', '22', 1, 50);
    expect(page.data.filter((row) => row.processNumber === 7)).toMatchObject([{ id: '56', runId: '22' }]);
    expect(page.data.some((row) => row.runId === '11')).toBe(false);
    expect(page.meta.count).toBe(4);
  });

  it('запрашивает общую переписку один раз при выборе любого ТС, сохраняя исходные подписи старых сообщений', async () => {
    const { discussion, api } = fixture(undefined, false, 7);
    const first = await discussion.list('run', '11', 1, 50);
    const second = await discussion.list('run', '22', 1, 50);
    expect(first).toEqual(second);
    expect(first.data.filter((row) => row.source === 'Процесс №7')).toMatchObject([{ runId: '11', id: '56' }]);
    expect(first.data.filter((row) => row.source?.startsWith('ТС А'))).toHaveLength(2);
    expect(api.request).toHaveBeenCalledTimes(2);
    expect(api.resource.mock.calls.map(([name]) => name)).toEqual([
      'transport_runs',
      'logistics_work_items',
      'shipment_comments',
      'transport_runs',
      'logistics_work_items',
      'shipment_comments',
    ]);
    expect(first.meta.count).toBe(5);
  });
  it('передаёт ТС для серверной проверки доступа к процессу', async () => {
    const { discussion, create } = fixture();
    await discussion.send('22', 'Отправлено', ['4']);
    expect(create).toHaveBeenCalledWith({ values: { runId: '22', text: 'Отправлено', attachmentIds: ['4'] } });
  });
});

it('добавляет обсуждение реэкспорта с отдельным ТС ровно один раз', async () => {
  const { discussion } = fixture(undefined, true);
  const page = await discussion.list('run', '11', 1, 50);
  expect(page.data.filter((item) => item.source === 'ТС А103ВС')).toHaveLength(1);
});

it('загружает старое сообщение ДТ по ключу именно этой поставки, даже при совпадении ID с комментарием ТС', async () => {
  const list = vi.fn().mockResolvedValue({ data: { data: [{ id: '7', text: 'Оригинал' }] } });
  const api = {
    resource: (name: string) => ({
      get: async () => ({ data: { data: { id: '4' } } }),
      list: name === 'shipments.comments' ? list : async () => ({ data: { data: [] } }),
    }),
    request: vi.fn(),
  };
  list.mockResolvedValueOnce({ data: { data: [{ id: '99', text: 'Новое' }], meta: { count: 80 } } });
  const result = await new WorkspaceDiscussionApi(api as unknown as APIClient).list('shipment', '4', 1, 1, '7');
  expect(result.data.map((row) => row.messageKey)).toEqual(['shipment:99', 'shipment:7']);
  expect(list.mock.calls[1][0].filter).toEqual({ id: '7' });
});
