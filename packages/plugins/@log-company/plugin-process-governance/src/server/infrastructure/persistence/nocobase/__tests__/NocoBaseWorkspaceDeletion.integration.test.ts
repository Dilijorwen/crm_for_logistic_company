/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Context } from '@nocobase/actions';
import {
  createMockDatabase,
  type Database,
  type Model,
  type Transaction,
  type BelongsToManyRepository,
} from '@nocobase/database';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DeleteWorkspaceShipments } from '../../../../application/logistics/DeleteWorkspaceShipments';
import { clientShipmentsField, shipmentChineseClientsField } from '../../../metadata/LogisticsAssociationFields';
import { configureShipmentClientDeletionRules } from '../LogisticsIntegrityGuard';
import { NocoBaseWorkspaceDeletion } from '../NocoBaseWorkspaceDeletion';

describe('workspace deletion transaction with real repositories', () => {
  let db: Database;
  beforeEach(async () => {
    db = await createMockDatabase({ dialect: 'sqlite', storage: ':memory:' });
    db.collection({
      name: 'transport_runs',
      fields: [
        { name: 'run_number', type: 'integer' },
        { name: 'registration_number_input', type: 'string' },
        {
          name: 'shipments',
          type: 'belongsToMany',
          target: 'shipments',
          through: 'transport_run_shipments',
          foreignKey: 'transport_run_id',
          otherKey: 'shipment_id',
          onDelete: 'CASCADE',
        },
      ],
    });
    db.collection({
      name: 'shipments',
      fields: [
        { name: 'shipment_number', type: 'integer' },
        {
          name: 'runs',
          type: 'belongsToMany',
          target: 'transport_runs',
          through: 'transport_run_shipments',
          foreignKey: 'shipment_id',
          otherKey: 'transport_run_id',
          onDelete: 'CASCADE',
        },
      ],
    });
    db.collection({
      name: 'logistics_work_items',
      autoGenId: false,
      fields: [{ name: 'id', type: 'string', primaryKey: true }],
    });
    await db.sync();
    await db.getRepository('shipments').create({
      values: [
        { id: 100, shipment_number: 48 },
        { id: 101, shipment_number: 49 },
      ],
    });
    await db.getRepository('transport_runs').create({
      values: [
        { id: 10, run_number: 46, registration_number_input: 'А123', shipments: [100, 101] },
        { id: 11, run_number: 47, registration_number_input: 'С789', shipments: [100] },
      ],
    });
    await db
      .getRepository('logistics_work_items')
      .create({ values: [{ id: '10:100' }, { id: '10:101' }, { id: '11:100' }] });
  });
  afterEach(async () => {
    await db.close();
  });

  function deletion(denied?: string, filter?: Record<string, unknown>) {
    const context = {
      state: {},
      get: () => '+00:00',
      can: ({ resource, action }: { resource: string; action: string }) =>
        `${resource}:${action}` === denied ? null : { params: { filter } },
    } as unknown as Context;
    return new DeleteWorkspaceShipments(new NocoBaseWorkspaceDeletion(db, context));
  }

  it.each([true, false])('завершает удаление файлов вместе с транзакцией, сбой при обработке ТС: %s', async (fail) => {
    const events: string[] = [];
    type Stage = () => Promise<{ commit(): Promise<void>; rollback(): Promise<void> }>;
    for (const resource of ['shipments', 'transport_runs']) {
      db.on(
        `${resource}.beforeDestroy`,
        async (model: Model, options: { deferWorkspaceRemoval: (prepare: Stage) => void }) => {
          const id = String(model.get('id'));
          options.deferWorkspaceRemoval(async () => {
            events.push('stage ' + id);
            if (fail && resource === 'transport_runs') throw new Error('share unavailable');
            return {
              async commit() {
                events.push('commit ' + id);
              },
              async rollback() {
                events.push('rollback ' + id);
              },
            };
          });
        },
      );
    }
    const selection = { shipmentIds: ['101'], runIds: ['10'] };
    const action = deletion();
    const preview = await action.previewSelection(selection);
    expect(events).toEqual([]);
    const removal = action.executeSelection({ ...selection, expectedRevision: preview.revision });
    if (fail) {
      await expect(removal).rejects.toThrow('share unavailable');
      expect(events).toEqual(['stage 101', 'stage 10', 'rollback 101']);
      expect(await db.getRepository('transport_run_shipments').count()).toBe(3);
    } else {
      await removal;
      expect(events).toEqual(['stage 101', 'stage 10', 'commit 101', 'commit 10']);
    }
    expect(await db.getRepository('shipments').count()).toBe(fail ? 2 : 1);
    expect(await db.getRepository('transport_runs').count()).toBe(fail ? 2 : 1);
  });

  it('скрывает исключённые поля в подтверждении удаления и связанных записях', async () => {
    const context = {
      state: {},
      get: () => '+00:00',
      can: () => ({ params: { except: ['registration_number_input', 'shipment_number'] } }),
    } as unknown as Context;
    const action = new DeleteWorkspaceShipments(new NocoBaseWorkspaceDeletion(db, context));
    const preview = await action.previewSelection({ runIds: ['10'], shipmentIds: ['100'] });
    expect(preview).toMatchObject({
      runs: [{ id: '10', number: '—' }],
      shipments: [{ id: '100', number: '—' }],
      standaloneShipments: [{ id: '101', number: '—' }],
      affectedRuns: [{ id: '11', number: '—' }],
    });
  });

  it('различает выбранные записи и сохраняемые записи, у которых изменятся связи', async () => {
    const selection = { runIds: ['10'], shipmentIds: ['100'] };
    const preview = await deletion().previewSelection(selection);

    expect(preview).toMatchObject({
      runs: [{ id: '10', number: 'А123' }],
      shipments: [{ id: '100', number: '48' }],
      standaloneShipments: [{ id: '101', number: '49' }],
      affectedRuns: [{ id: '11', number: 'С789' }],
      emptiedRuns: [{ id: '11', number: 'С789' }],
    });
    expect(await db.getRepository('transport_run_shipments').count()).toBe(3);
    await expect(deletion().executeSelection({ ...selection, expectedRevision: preview.revision })).resolves.toEqual(
      selection,
    );
    expect(await db.getRepository('shipments').findById(101)).toBeTruthy();
    expect(await db.getRepository('transport_runs').findById(11)).toBeTruthy();
  });

  it('не удаляет записи, если новая связь изменила последствия подтверждённой операции', async () => {
    const selection = { runIds: ['10'], shipmentIds: ['100'] };
    const preview = await deletion().previewSelection(selection);
    await db.getRepository<BelongsToManyRepository>('transport_runs.shipments', 11).add(101);

    await expect(
      deletion().executeSelection({ ...selection, expectedRevision: preview.revision }),
    ).rejects.toMatchObject({
      code: 'SELECTION_CHANGED',
    });
    expect(await db.getRepository('transport_runs').count()).toBe(2);
    expect(await db.getRepository('shipments').count()).toBe(2);
    expect(await db.getRepository('transport_run_shipments').count()).toBe(4);
  });

  it('останавливает удаление одного ТС, если к нему привязали ещё одну общую карточку', async () => {
    const selection = { runIds: ['11'], shipmentIds: [] };
    const preview = await deletion().previewSelection(selection);
    await db.getRepository<BelongsToManyRepository>('transport_runs.shipments', 11).add(101);
    const current = await deletion().previewSelection(selection);
    expect(preview.standaloneShipments).toEqual([]);
    expect(current.standaloneShipments).toEqual([]);
    await expect(
      deletion().executeSelection({ ...selection, expectedRevision: preview.revision }),
    ).rejects.toMatchObject({ code: 'SELECTION_CHANGED' });
    expect(await db.getRepository('transport_runs').findById(11)).toBeTruthy();
    expect(await db.getRepository('transport_run_shipments').count()).toBe(4);
    await deletion().executeSelection({ ...selection, expectedRevision: current.revision });
    expect(await db.getRepository('transport_runs').count()).toBe(1);
    expect(await db.getRepository('shipments').count()).toBe(2);
  });

  it('не раскрывает скрытую поставку и скрытый номер в результатах предпросмотра', async () => {
    const context = {
      state: {},
      get: () => '+00:00',
      can: ({ resource, action }: { resource: string; action: string }) => {
        if (action !== 'list') return {};
        return resource === 'shipments' ? { params: { filter: { id: 100 } } } : { params: { fields: ['id'] } };
      },
    } as unknown as Context;
    const useCase = new DeleteWorkspaceShipments(new NocoBaseWorkspaceDeletion(db, context));
    const availability = await useCase.selectionAvailability({ runIds: ['10'], shipmentIds: ['100', '101', '999'] });

    expect(availability).toEqual({
      runs: { '10': null },
      shipments: { '100': null, '101': 'notFound', '999': 'notFound' },
    });
    const preview = await useCase.previewSelection({ runIds: ['10'], shipmentIds: [] });
    expect(preview.runs).toEqual([{ id: '10', number: '—' }]);
    expect(preview.standaloneShipments).toEqual([]);
  });

  it('не разрешает удалить поставку, если недоступен один из её машин', async () => {
    const context = {
      state: {},
      get: () => '+00:00',
      can: ({ resource, action }: { resource: string; action: string }) =>
        resource === 'transport_runs' && action === 'list' ? { params: { filter: { id: 10 } } } : {},
    } as unknown as Context;
    const useCase = new DeleteWorkspaceShipments(new NocoBaseWorkspaceDeletion(db, context));
    const selection = { runIds: [], shipmentIds: ['100'] };

    await expect(useCase.selectionAvailability(selection)).resolves.toEqual({
      runs: {},
      shipments: { '100': 'linkedRunForbidden' },
    });
    await expect(useCase.previewSelection(selection)).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('передаёт данные пользователя и транзакцию в обработчики только удаляемых связей', async () => {
    const detached: { runId: string; shipmentId: string; hasUser: boolean; hasTransaction: boolean }[] = [];
    db.on(
      'transport_run_shipments.afterDestroy',
      (model: Model, options: { context?: Context; transaction?: Transaction }) => {
        detached.push({
          runId: String(model.get('transport_run_id')),
          shipmentId: String(model.get('shipment_id')),
          hasUser: options.context?.state.currentUser?.id === 1,
          hasTransaction: Boolean(options.transaction),
        });
      },
    );
    const context = { state: { currentUser: { id: 1 } }, get: () => '+00:00', can: () => ({}) } as unknown as Context;
    const useCase = new DeleteWorkspaceShipments(new NocoBaseWorkspaceDeletion(db, context));
    await useCase.executeSelection({ runIds: [], shipmentIds: ['100'] });

    expect(detached.sort((left, right) => left.runId.localeCompare(right.runId))).toEqual([
      { runId: '10', shipmentId: '100', hasUser: true, hasTransaction: true },
      { runId: '11', shipmentId: '100', hasUser: true, hasTransaction: true },
    ]);
    expect(await db.getRepository('transport_run_shipments').count()).toBe(1);
  });

  it.each([false, true])('deletes a shipment with a client after run deletion=%s', async (removeRunsFirst) => {
    db.collection({ name: 'chinese_clients' });
    db.collection({ name: 'shipment_chinese_clients', timestamps: false });
    // The inverse association can register its RESTRICT option first in NocoBase.
    db.getCollection('chinese_clients').setField(clientShipmentsField.name, { ...clientShipmentsField });
    db.getCollection('shipments').setField(shipmentChineseClientsField.name, { ...shipmentChineseClientsField });
    await db.sync();
    configureShipmentClientDeletionRules(db);
    await db.getRepository('chinese_clients').create({ values: { id: 20 } });
    await db.getRepository('shipment_chinese_clients').create({
      values: [
        { shipment_id: 100, chinese_client_id: 20 },
        { shipment_id: 101, chinese_client_id: 20 },
      ],
    });
    if (removeRunsFirst) await deletion().executeSelection({ runIds: ['10', '11'], shipmentIds: [] });

    await expect(deletion().executeSelection({ runIds: [], shipmentIds: ['100'] })).resolves.toEqual({
      runIds: [],
      shipmentIds: ['100'],
    });

    expect(await db.getRepository('transport_runs').count()).toBe(removeRunsFirst ? 0 : 2);
    expect(await db.getRepository('shipments').findById(101)).toBeTruthy();
    expect(await db.getRepository('shipment_chinese_clients').count({ filter: { shipment_id: 100 } })).toBe(0);
    expect(await db.getRepository('shipment_chinese_clients').count({ filter: { shipment_id: 101 } })).toBe(1);
    await expect(db.getRepository('chinese_clients').destroy({ filterByTk: 20 })).rejects.toThrow('RESTRICT');
    expect(await db.getRepository('chinese_clients').findById(20)).toBeTruthy();
  });

  it('removes a shipment from all runs and deletes only the run that becomes empty', async () => {
    const hookIds: string[] = [];
    db.on('shipments.beforeDestroy', async (model: Model, options: { transaction?: Transaction }) => {
      expect(
        await db
          .getRepository('transport_run_shipments')
          .count({ filter: { shipment_id: model.get('id') }, transaction: options.transaction }),
      ).toBe(0);
      hookIds.push(String(model.get('id')));
    });
    expect(await deletion().execute(['10:100', '11:100', '10:100'])).toEqual({
      shipments: 1,
      runs: 1,
      shipmentIds: ['100'],
      runIds: ['11'],
    });
    expect(await db.getRepository('transport_runs').count()).toBe(1);
    expect(await db.getRepository('transport_runs').findById(10)).toBeTruthy();
    expect(await db.getRepository('shipments').count()).toBe(1);
    expect(await db.getRepository('transport_run_shipments').count()).toBe(1);
    expect(hookIds).toEqual(['100']);
  });

  it('deletes every emptied run when the entire selection is removed', async () => {
    expect(await deletion().execute(['10:100', '10:101'])).toEqual({
      shipments: 2,
      runs: 2,
      shipmentIds: ['100', '101'],
      runIds: ['10', '11'],
    });
    expect(await db.getRepository('transport_runs').count()).toBe(0);
    expect(await db.getRepository('shipments').count()).toBe(0);
  });

  it('preserves every source row and link when run deletion is forbidden', async () => {
    await expect(deletion('transport_runs:destroy').execute(['10:100'])).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(await db.getRepository('shipments').count()).toBe(2);
    expect(await db.getRepository('transport_run_shipments').count()).toBe(3);
  });

  it('checks source scopes and rejects missing links', async () => {
    await expect(deletion(undefined, { id: 999 }).execute(['10:100'])).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(deletion().execute(['99:100'])).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(await db.getRepository('transport_run_shipments').count()).toBe(3);
  });

  it('rolls back detached links and deleted shipments after a later source hook fails', async () => {
    db.on('transport_runs.beforeDestroy', () => {
      throw new Error('source failure');
    });
    await expect(deletion().execute(['10:100'])).rejects.toThrow('source failure');
    expect(await db.getRepository('transport_runs').count()).toBe(2);
    expect(await db.getRepository('shipments').count()).toBe(2);
    expect(await db.getRepository('transport_run_shipments').count()).toBe(3);
  });
});
