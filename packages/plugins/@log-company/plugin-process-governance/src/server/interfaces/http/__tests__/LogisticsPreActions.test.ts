/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Plugin } from '@nocobase/server';
import { describe, expect, it, vi } from 'vitest';
import { ValidateRunParents } from '../../../application/logistics/ValidateRunParents';
import { ValidateShipmentDeletion } from '../../../application/logistics/ValidateShipmentDeletion';
import type { LogisticsRepository } from '../../../application/logistics/ports/LogisticsRepository';
import { processAnchor } from '../../processAnchor';
import { LogisticsPreActions } from '../LogisticsPreActions';

type PreActionHandler = (context: Record<string, unknown>, next: () => Promise<unknown>) => Promise<void>;

function setup(linkedRunCount = 0, genericHandlers: PreActionHandler[] = [], linked = ['existing-shipment']) {
  const handlers = new Map<string, PreActionHandler>();
  const plugin = {
    app: {
      resourcer: {
        registerPreActionHandler: (name: string, handler: PreActionHandler) => handlers.set(name, handler),
        getRegisteredPreActionHandlers: () => genericHandlers,
      },
    },
    db: {
      getCollection: () => ({
        getFields: () => [
          { name: 'shipment_number', options: {} },
          { name: 'invoice_number', options: {} },
          { name: 'company_id', options: { isForeignKey: true } },
        ],
      }),
      getRepository: (name: string) => ({
        findOne: async () => ({ id: '100' }),
        find: async ({ filter }: { filter: { id?: { $in: string[] } } }) => {
          const ids = name === 'shipments' ? filter.id?.$in ?? [] : linked;
          return ids.map((id) => ({ get: () => id }));
        },
      }),
    },
  } as unknown as Plugin;
  const repository = {
    getRunParentIds: vi.fn(async () => []),
    lockRunParentGraph: vi.fn(async () => undefined),
    runParentSelectionCreatesCycle: vi.fn(async () => false),
    countShipmentRunLinks: vi.fn(async () => linkedRunCount),
  } as unknown as LogisticsRepository;
  new LogisticsPreActions(
    plugin,
    repository,
    new ValidateRunParents(repository),
    new ValidateShipmentDeletion(repository),
  ).register();
  return { handlers, repository };
}

describe('LogisticsPreActions', () => {
  it('не теряет заказы при некорректной отправке одной ДТ несколько раз или без сохранения связей', async () => {
    const { handlers } = setup();
    const save = vi.fn();
    const row = { id: '39', _workspaceCargoOrderIds: ['2'] };
    for (const payload of [
      { values: { shipments: [row] } },
      { updateAssociationValues: ['shipments'], values: { shipments: [row, 39] } },
    ]) {
      const params = { workspaceUnified: true, ...payload };
      await expect(
        handlers.get('transport_runs:create')?.({ action: { actionName: 'create', params } }, save),
      ).rejects.toMatchObject({ status: 400 });
    }
    expect(save).not.toHaveBeenCalled();
  });

  it('unlinks only the explicitly removed shipment when saving the unified form', async () => {
    const { handlers } = setup(
      0,
      [
        async (_context, next) => {
          await next();
        },
      ],
      ['101', '102'],
    );
    const params = {
      workspaceUnified: true,
      filterByTk: '10',
      updateAssociationValues: ['shipments'],
      values: { shipments: [], _workspaceDetachedShipmentIds: ['101'] },
    };
    const write = vi.fn(async () => {
      expect(params.values).toEqual({ shipments: ['102'] });
    });
    await handlers.get('transport_runs:update')?.({ action: { actionName: 'update', params } }, write);
    expect(write).toHaveBeenCalledOnce();
  });
  it('не принимает некорректный список новых связей и не привязывает снятую ДТ из старой формы', async () => {
    const { handlers } = setup(
      0,
      [
        async (_ctx, next) => {
          await next();
        },
      ],
      [],
    );
    const write = vi.fn();
    const update = (values: Record<string, unknown>) =>
      handlers.get('transport_runs:update')?.(
        {
          action: {
            actionName: 'update',
            params: {
              workspaceUnified: true,
              filterByTk: '10',
              updateAssociationValues: ['shipments'],
              values: { shipments: [{ id: '101' }], ...values },
            },
          },
        },
        write,
      );
    await expect(update({ _workspaceAttachedShipmentIds: [{ id: '101' }] })).rejects.toMatchObject({ status: 400 });
    await expect(update({})).rejects.toMatchObject({ status: 409 });
    await expect(update({ _workspaceAttachedShipmentIds: [] })).rejects.toMatchObject({ status: 409 });
    expect(write).not.toHaveBeenCalled();
  });

  it('требует однозначный идентификатор ТС для сохранения связей из единой формы', async () => {
    const { handlers } = setup(
      0,
      [
        async (_ctx, next) => {
          await next();
        },
      ],
      ['101'],
    );
    const write = vi.fn();
    for (const filterByTk of [undefined, '', {}, ['10', '11'], { id: '10' }, '10,11']) {
      const params = {
        workspaceUnified: true,
        filterByTk,
        updateAssociationValues: ['shipments'],
        values: { shipments: [{ id: '101' }] },
      };
      await expect(
        handlers.get('transport_runs:update')?.({ action: { actionName: 'update', params } }, write),
      ).rejects.toMatchObject({ status: 400 });
    }
    expect(write).not.toHaveBeenCalled();
  });

  it('checks native nested ACL and preserves links to shipments hidden from the unified form', async () => {
    const params = {
      workspaceUnified: true,
      filterByTk: '10',
      updateAssociationValues: ['shipments', 'shipments.company'],
      values: {
        _workspaceAttachedShipmentIds: ['103'],
        shipments: [
          {
            id: '103',
            invoice_number: 'INV-1',
            company: { id: 'company-1', name: 'Компания' },
            shipment_number: 25,
          },
        ] as unknown[],
      },
    };
    const checkAcl: PreActionHandler = async (_context, next) => {
      expect(params.updateAssociationValues).toEqual(['shipments']);
      expect(params.values).toEqual([
        { shipments: [] },
        { shipments: [{ id: '103', invoice_number: 'INV-1', company: 'company-1' }] },
      ]);
      Object.assign(params, { values: [{ shipments: [] }, { shipments: ['103'] }] });
      await next();
    };
    const { handlers } = setup(0, [checkAcl]);
    const write = vi.fn(async () => {
      expect(params.values.shipments).toEqual(['103', 'existing-shipment']);
    });
    await handlers.get('transport_runs:update')?.({ action: { actionName: 'update', params } }, write);
    expect(write).toHaveBeenCalledOnce();
  });

  it('keeps all selected client identifiers and strips nested client updates', async () => {
    const { handlers } = setup();
    const params = {
      values: { chinese_client: [{ id: 'client-1', name: 'Changed' }, { id: 'client-2' }, { id: 'client-1' }] },
      updateAssociationValues: ['chinese_client', 'chinese_client.name'],
    };
    await handlers.get('shipments:update')?.({ action: { actionName: 'update', params } }, async () => undefined);
    expect(params.values.chinese_client).toEqual(['client-1', 'client-2']);
    expect(params.updateAssociationValues).toEqual([]);
  });

  it('rejects clearing the client selection before persistence', async () => {
    const { handlers } = setup();
    const next = vi.fn();
    await expect(
      handlers.get('shipments:update')?.(
        { action: { actionName: 'update', params: { values: { chinese_client: [] } } } },
        next,
      ),
    ).rejects.toMatchObject({ status: 400 });
    expect(next).not.toHaveBeenCalled();
  });

  it('keeps source run references without saving stale nested association snapshots', async () => {
    const { handlers } = setup();
    const params = {
      values: { runs: [{ id: 'run-1', transport_run_shipments: { transport_run_id: undefined } }] },
      updateAssociationValues: ['runs', 'runs.shipments', 'comments'],
    };
    await handlers.get('shipments:create')?.({ action: { actionName: 'create', params } }, async () => undefined);
    expect(params.values.runs).toEqual(['run-1']);
    expect(params.updateAssociationValues).toEqual(['comments']);
  });

  it('rejects an undefined run with a public validation error before persistence', async () => {
    const { handlers } = setup();
    const next = vi.fn();
    await expect(
      handlers.get('shipments:create')?.(
        { action: { actionName: 'create', params: { values: { runs: [{}] } } } },
        next,
      ),
    ).rejects.toMatchObject({ status: 400 });
    expect(next).not.toHaveBeenCalled();
  });

  it('keeps a run save from overwriting shipments with stale nested snapshots', async () => {
    const { handlers } = setup();
    const next = vi.fn(async () => undefined);
    const handler = handlers.get('transport_runs:update');
    if (!handler) {
      throw new Error('transport_runs:update pre-action was not registered');
    }
    const params = {
      values: {
        status: 'in_work',
        shipments: [
          {
            id: 'shipment-1',
            display_name: 'Старое название',
            chinese_client: { id: 'old-client', name: 'Старый клиент' },
            chinese_client_id: 'old-client',
          },
          { id: 'shipment-2', display_name: 'Ещё одно старое название' },
        ],
      },
      updateAssociationValues: ['shipments', 'shipments.chinese_client', 'managers'],
    };

    await handler({ action: { actionName: 'update', params } }, next);

    expect(params.values).toEqual({
      status: 'in_work',
      shipments: ['shipment-1', 'shipment-2'],
    });
    expect(params.updateAssociationValues).toEqual(['managers']);
    expect(next).toHaveBeenCalledOnce();
  });

  it('preserves an explicit request to clear all shipment links from a run', async () => {
    const { handlers } = setup();
    const next = vi.fn(async () => undefined);
    const handler = handlers.get('transport_runs:update');
    if (!handler) {
      throw new Error('transport_runs:update pre-action was not registered');
    }
    const params = {
      values: { shipments: [] },
      updateAssociationValues: ['shipments'],
    };

    await handler({ action: { actionName: 'update', params } }, next);

    expect(params.values).toEqual({ shipments: [] });
    expect(params.updateAssociationValues).toEqual([]);
    expect(next).toHaveBeenCalledOnce();
  });

  it('keeps shipment forms from updating selected reference records', async () => {
    const { handlers } = setup();
    const next = vi.fn(async () => undefined);
    const handler = handlers.get('shipments:update');
    if (!handler) {
      throw new Error('shipments:update pre-action was not registered');
    }
    const params = {
      values: {
        chinese_client: { name: 'Клиент без доступного ID' },
        company: { id: 'company-1', name: 'Компания' },
        invoice_number: 'INV-1',
      },
      updateAssociationValues: ['chinese_client', 'company', 'company.responsible_user', 'comments'],
    };

    await handler({ action: { actionName: 'update', params } }, next);

    expect(params.values).toEqual({ company: 'company-1', invoice_number: 'INV-1' });
    expect(params.updateAssociationValues).toEqual(['comments']);
    expect(next).toHaveBeenCalledOnce();
  });

  it('converts reference objects to IDs when a shipment is created inside a run', async () => {
    const { handlers } = setup();
    const next = vi.fn(async () => undefined);
    const handler = handlers.get('transport_runs.shipments:create');
    if (!handler) {
      throw new Error('transport_runs.shipments:create pre-action was not registered');
    }
    const params = {
      values: {
        chinese_client: { id: 'client-1', name: 'Клиент' },
        company: { id: 'company-1', name: 'Компания' },
      },
      updateAssociationValues: ['chinese_client', 'company'],
    };

    await handler({ action: { actionName: 'create', params } }, next);

    expect(params.values).toEqual({ chinese_client: ['client-1'], company: 'company-1' });
    expect(params.updateAssociationValues).toEqual([]);
    expect(next).toHaveBeenCalledOnce();
  });

  it('denies manual creation of shipment history even if ACL was configured incorrectly', async () => {
    const { handlers } = setup();
    const next = vi.fn(async () => undefined);
    const handler = handlers.get('shipment_history:create');
    if (!handler) {
      throw new Error('shipment_history:create pre-action was not registered');
    }

    await expect(handler({}, next)).rejects.toMatchObject({ status: 403 });
    expect(next).not.toHaveBeenCalled();
  });

  it('denies manual deletion of run history without blocking internal cascades', async () => {
    const { handlers } = setup();
    const next = vi.fn(async () => undefined);
    const handler = handlers.get('transport_run_history:destroy');
    if (!handler) {
      throw new Error('transport_run_history:destroy pre-action was not registered');
    }

    await expect(handler({}, next)).rejects.toMatchObject({ status: 403 });
    expect(next).not.toHaveBeenCalled();
  });

  it('returns a conflict and an actionable message when a shipment is still linked', async () => {
    const { handlers } = setup(2);
    const next = vi.fn(async () => undefined);
    const handler = handlers.get('shipments:destroy');
    if (!handler) {
      throw new Error('shipments:destroy pre-action was not registered');
    }

    await expect(handler({ action: { params: { filterByTk: 'shipment-1' } } }, next)).rejects.toMatchObject({
      status: 409,
      message: 'Нельзя удалить поставку, пока она связана с ТС. Удалите связанные ТС или уберите поставку из них.',
    });
    expect(next).not.toHaveBeenCalled();
  });

  it('checks the combined parents on add, only replacements on set and skips checks on remove', async () => {
    const { handlers, repository } = setup();
    vi.mocked(repository.getRunParentIds).mockResolvedValue(['parent-1']);
    const next = vi.fn(async () => undefined);
    for (const actionName of ['add', 'set', 'remove']) {
      const params = { associatedIndex: 'run', filterByTks: [{ id: 'parent-2' }, 'parent-2'] };
      await handlers.get(`transport_runs.parent_runs:${actionName}`)?.({ action: { actionName, params } }, next);
    }

    expect(repository.getRunParentIds).toHaveBeenCalledOnce();
    expect(repository.runParentSelectionCreatesCycle).toHaveBeenNthCalledWith(
      1,
      'run',
      ['parent-1', 'parent-2'],
      undefined,
    );
    expect(repository.runParentSelectionCreatesCycle).toHaveBeenNthCalledWith(2, 'run', ['parent-2'], undefined);
    expect(repository.runParentSelectionCreatesCycle).toHaveBeenCalledTimes(2);
    expect(next).toHaveBeenCalledTimes(3);
  });

  it.each(['create', 'update'])('rejects a self-link in a batch on %s', async (actionName) => {
    const { handlers, repository } = setup();
    const next = vi.fn(async () => undefined);
    const values = [
      { child_run_id: 'run-1', parent_run_id: 'run-2' },
      { childRunId: 'run-3', parentRunId: 'run-3' },
    ];
    const handler = handlers.get(`transport_run_parent_links:${actionName}`);
    await expect(handler?.({ action: { actionName, params: { values } } }, next)).rejects.toMatchObject({
      status: 400,
    });
    expect(repository.runParentSelectionCreatesCycle).toHaveBeenCalledWith('run-1', ['run-2'], undefined);
    expect(next).not.toHaveBeenCalled();
  });

  it('blocks a self-reference before changing the run relation', async () => {
    const { handlers } = setup();
    const next = vi.fn(async () => undefined);
    const handler = handlers.get('transport_runs.parent_runs:add');
    if (!handler) {
      throw new Error('transport_runs.parent_runs:add pre-action was not registered');
    }

    await expect(
      handler({ action: { actionName: 'add', sourceId: 'run-1', params: { values: ['run-1'] } } }, next),
    ).rejects.toMatchObject({ status: 400, message: 'Нельзя выбрать текущее ТС как исходное для реэкспорта.' });
    expect(next).not.toHaveBeenCalled();
  });
});

it('добавление ТС требует прав на исходное ТС и ограничено текущим созданием', async () => {
  const { handlers } = setup();
  const create = handlers.get('transport_runs:create');
  if (!create) throw new Error('Создание ТС не зарегистрировано');
  const params = { workspaceUnified: true, workspaceJoinRunId: '100', values: {} };
  const action = { actionName: 'create', params };
  const save = vi.fn(async () => processAnchor.getStore());
  await expect(
    create({ action, can: ({ action }: { action: string }) => (action === 'list' ? {} : null) }, save),
  ).rejects.toMatchObject({ status: 403 });
  expect(save).not.toHaveBeenCalled();
  await create({ action, can: () => ({}) }, save);
  expect(await save.mock.results[0].value).toBe('100');
  expect(processAnchor.getStore()).toBeUndefined();
});
