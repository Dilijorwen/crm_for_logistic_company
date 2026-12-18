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
import { WorkspaceDeletionApi } from '../WorkspaceDeletionApi';

vi.mock('@nocobase/client', () => ({}));
vi.mock('@nocobase/flow-engine', () => ({}));

function setup() {
  const list = vi
    .fn()
    .mockResolvedValueOnce({
      data: {
        data: [
          { id: '32:41', registration_number: 'А 317 КМ 125', run_number: 160 },
          { id: '32:42', registration_number: 'А 317 КМ 125', run_number: 160 },
          { id: '31:41', registration_number: 'М 582 РТ 25', run_number: 159 },
          { id: '30:0', registration_number: 'В 123 РТ 25', run_number: 158 },
        ],
        meta: {
          count: 2,
          workspace: {
            trips: [
              {
                number: 7,
                runIds: ['32', '31'],
                cardNumbers: { 41: 1, 42: 2 },
                vehicles: [
                  { id: '32', shipmentIds: ['41', '42'] },
                  { id: '31', shipmentIds: ['41'] },
                ],
              },
            ],
          },
        },
      },
    })
    .mockResolvedValueOnce({
      data: {
        data: [{ id: 41, shipment_number: 118, declaration_number: 'ДТ-1', application_number: 'ЗВ-1' }],
        meta: { count: 1 },
      },
    });
  const request = vi.fn().mockResolvedValue({
    data: {
      data: {
        processes: { 7: null },
        processSizes: { 7: { runs: 2, shipments: 2 } },
        runs: { 32: null, 31: null, 30: 'forbidden' },
        shipments: { 41: null },
      },
    },
  });
  const resource = vi.fn(() => ({ list }));
  const api = new WorkspaceDeletionApi({ resource, request } as unknown as APIClient);
  return { api, request, resource, list };
}

describe('Выбор процессов для удаления', () => {
  it('показывает ТС с госномером, общую карточку один раз в процессе и отдельное ТС без процесса', async () => {
    const { api, request, resource, list } = setup();
    const { rows, total } = await api.groups(1, true);
    expect(total).toBe(2);
    expect(resource).toHaveBeenCalledWith('logistics_work_items');
    expect(list).toHaveBeenCalledWith(expect.objectContaining({ workspaceGroupByRun: true, page: 1, pageSize: 9 }));
    expect(request).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { processNumbers: ['7'], runIds: ['32', '31', '30'], shipmentIds: [] },
      }),
    );
    expect(rows[0].process?.shipments).toEqual([
      { id: '41', number: '1', processNumber: '7' },
      { id: '42', number: '2', processNumber: '7' },
    ]);
    expect(rows[0].runs.map(({ number }) => number)).toEqual(['А 317 КМ 125', 'М 582 РТ 25']);
    expect(rows[1].process).toBeUndefined();
    expect(rows[1].runs[0].blockReason).toBe('forbidden');
    const cards = await api.linkedShipments(rows[0].runs[1], 1);
    expect(resource).toHaveBeenCalledWith('transport_runs.shipments', '31');
    expect(cards.rows[0]).toMatchObject({ number: '1', processNumber: '7', declaration: 'ДТ-1' });
  });

  it('собирает все карточки процесса из разделённых правами групп с одним номером', async () => {
    const { api, list } = setup();
    list.mockReset().mockResolvedValueOnce({
      data: {
        data: [{ id: '32:41' }, { id: '31:42' }],
        meta: {
          count: 2,
          workspace: {
            trips: [
              { number: 7, runIds: ['32'], cardNumbers: { 41: 1 }, vehicles: [{ id: '32', shipmentIds: ['41'] }] },
              { number: 7, runIds: ['31'], cardNumbers: { 42: 2 }, vehicles: [{ id: '31', shipmentIds: ['42'] }] },
            ],
          },
        },
      },
    });
    const { rows } = await api.groups(1, true);
    expect(rows).toHaveLength(1);
    expect(rows[0].process?.blockReason).toBeNull();
    expect(rows[0].process?.runs.map(({ id }) => id)).toEqual(['32', '31']);
    expect(rows[0].process?.shipments).toEqual([
      { id: '41', number: '1', processNumber: '7' },
      { id: '42', number: '2', processNumber: '7' },
    ]);
  });

  it.each([undefined, { runs: 3, shipments: 2 }, { runs: 2, shipments: 3 }])(
    'не выбирает невидимые на странице записи процесса при размере %j',
    async (size) => {
      const { api, request } = setup();
      request.mockResolvedValueOnce({
        data: { data: { runs: { 32: null, 31: null }, processes: { 7: null }, processSizes: { 7: size } } },
      });
      const { rows } = await api.groups(1, true);
      expect(rows[0].process?.blockReason).toBe('partialProcess');
      expect(rows[0].runs[0].blockReason).toBeNull();
    },
  );

  it('без доступа к списку процессов показывает номер связанной карточки из справочника', async () => {
    const { api, list } = setup();
    list
      .mockReset()
      .mockResolvedValueOnce({ data: { data: [{ id: 32, registration_number_input: 'А 317 КМ 125' }] } })
      .mockResolvedValueOnce({ data: { data: [{ id: 41, shipment_number: 118 }] } });
    const { rows } = await api.groups(1, false);
    const cards = await api.linkedShipments(rows[0].runs[0], 1);
    expect(cards.rows[0]).toMatchObject({ number: '118', processNumber: undefined });
  });

  it('не разрешает удаление процесса, если сервер не подтвердил доступ', async () => {
    const { api, request } = setup();
    request.mockResolvedValueOnce({ data: { data: { runs: { 32: null }, shipments: {} } } });
    const { rows } = await api.groups(1, true);
    expect(rows[0].process?.blockReason).toBe('notFound');
    expect(rows[0].runs[0].blockReason).toBeNull();
  });
});
