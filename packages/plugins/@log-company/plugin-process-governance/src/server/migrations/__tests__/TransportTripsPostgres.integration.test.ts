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
  type BelongsToManyRepository,
  type Model,
  type Database,
  type Transaction,
} from '@nocobase/database';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { migrationContext } from './migrationContext';
import { workspaceCardSearchFilter } from '../../infrastructure/read-model/workspaceCardSearchFilter';
import { DeleteWorkspaceShipments } from '../../application/logistics/DeleteWorkspaceShipments';
import type { planTripNumbers } from '../../domain/logistics/TransportTrips';
import { NocoBaseWorkspaceDeletion } from '../../infrastructure/persistence/nocobase/NocoBaseWorkspaceDeletion';
import ProcessMigration, { processLabels } from '../20261216010000-workspace-processes';
import { creatingProcess, processAnchor } from '../../interfaces/processAnchor';
import Migration, { vehicleLabelPatch } from '../20261215020000-transport-trips';
import { registerTransportTripHooks } from '../../interfaces/hooks/TransportTripHooks';
import ProcessDatesMigration from '../20261221020000-process-dates';
import ProcessCardMigration from '../20261218010000-process-card-numbers';
import {
  joinProcess,
  readProcessCardNumbers,
  readTripNumbers,
  synchronizeTripNumbers,
  transferDepartingProcesses,
} from '../../infrastructure/persistence/nocobase/TransportTripNumbers';
import { NocoBaseWorkspaceReadModel } from '../../infrastructure/read-model/NocoBaseWorkspaceReadModel';
import { WORKSPACE_PROCESS_CARD_JOIN_SQL } from '../../infrastructure/read-model/LogisticsWorkspaceViewSql';
import logisticsWorkItems from '../../collections/logisticsWorkItems';

it('updates standard labels without changing custom captions or field data', () => {
  const node = { uid: 'lcwsruntab', use: 'PageTabModel', props: { title: 'Машина', value: 'Машина' } };
  expect(vehicleLabelPatch(node)?.props).toEqual({ title: 'Транспортное средство', value: 'Машина' });
  expect(vehicleLabelPatch({ ...node, props: { title: 'Доставка' } })).toBeUndefined();
});

const enabled =
  process.env.LOGISTICS_POSTGRES_INTEGRATION === '1' &&
  process.env.DB_DIALECT === 'postgres' &&
  process.env.DB_TEST_PREFIX === 'logistics_test_trips';

describe.runIf(enabled)('PostgreSQL trip numbering and the grouped workspace', () => {
  let db: Database;
  type Transfers = ReturnType<typeof planTripNumbers>['transfers'];
  const transfers: Transfers = [];
  beforeEach(() => {
    transfers.length = 0;
  });
  beforeAll(async () => {
    db = await createMockDatabase();
    db.collection({
      name: 'transport_runs',
      fields: [
        { type: 'integer', name: 'run_number' },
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
    db.collection({ name: 'shipments', timestamps: false, fields: [{ type: 'integer', name: 'shipment_number' }] });
    db.collection({
      name: 'transport_run_shipments',
      timestamps: true,
      fields: [
        { type: 'bigInt', name: 'transport_run_id' },
        { type: 'bigInt', name: 'shipment_id' },
      ],
    });
    db.collection({
      name: 'transport_run_parent_links',
      timestamps: false,
      fields: [
        { type: 'bigInt', name: 'child_run_id' },
        { type: 'bigInt', name: 'parent_run_id' },
      ],
    });
    db.collection(logisticsWorkItems);
    await db.sync();
    await db.sequelize.query(`
     INSERT INTO shipments(id,shipment_number) VALUES(20,2),(30,3),(40,4);
     INSERT INTO transport_runs(id,run_number,"createdAt","updatedAt") VALUES (101,1,'2026-01-01',NOW()),(102,2,'2026-01-02',NOW()),(103,3,'2026-01-03',NOW()),(104,4,'2026-01-04',NOW());
     INSERT INTO transport_run_shipments(transport_run_id,shipment_id,"createdAt","updatedAt") VALUES (101,20,NOW(),NOW()),(102,20,NOW(),NOW()),(103,30,NOW(),NOW());
     CREATE OR REPLACE VIEW logistics_work_items AS
     SELECT r.id::text || ':' || COALESCE(s.shipment_id::text,'0') AS id,r.id AS run_id,r.run_number,
       r."createdAt" AS run_created_at, s.shipment_id,s.shipment_id::int AS shipment_number
     FROM transport_runs r LEFT JOIN transport_run_shipments s ON r.id=s.transport_run_id
   `);
    registerTransportTripHooks(
      db,
      (tx, changes, deleting) => synchronizeTripNumbers(db, tx, changes, deleting),
      (tx, id, anchor) => joinProcess(db, tx, id, anchor),
      (tx, where) => transferDepartingProcesses(db, tx, where),
    );
    db.on('logistics.processNumbersTransferred', (event: { transfers: Transfers; transaction: Transaction }) => {
      expect(event.transaction).toBeDefined();
      transfers.push(...event.transfers);
    });
  });
  afterAll(async () => {
    if (db) await db.close();
  });
  it('backfills, attaches, merges and splits without partial changes on rollback', async () => {
    const migration = new Migration(migrationContext(db));
    await migration.up();
    await migration.up();
    const cards = new ProcessCardMigration(migrationContext(db));
    await cards.up();
    await cards.up();
    await db.sequelize.query(`
      CREATE OR REPLACE VIEW logistics_work_items AS
      SELECT run.id::text || ':' || COALESCE(link.shipment_id::text,'0') AS id, run.id AS run_id, run.run_number,
        run."createdAt" AS run_created_at, link.shipment_id, link.shipment_id::int AS shipment_number,
        card.card_number AS process_card_number
      FROM transport_runs run LEFT JOIN transport_run_shipments link ON run.id=link.transport_run_id
      ${WORKSPACE_PROCESS_CARD_JOIN_SQL}
    `);
    const dates = new ProcessDatesMigration(migrationContext(db));
    await dates.up();
    const [history] = await db.sequelize.query(`
      SELECT d.trip_number FROM logistics_process_dates d
      JOIN transport_runs r ON r.id=101 WHERE d.trip_number=1 AND d.created_at = r."createdAt"`);
    expect(history).toEqual([{ trip_number: 1 }]);
    const localNumbers = (...ids: string[]) => db.sequelize.transaction((tx) => readProcessCardNumbers(db, tx, ids));
    expect(await localNumbers('101', '102', '103')).toEqual(
      new Map([
        ['20', 1],
        ['30', 1],
      ]),
    );
    const numbers = () => db.sequelize.transaction((tx) => readTripNumbers(db, tx));
    const initial = new Map([
      ['101', 1],
      ['102', 1],
      ['103', 2],
    ]);
    expect(await numbers()).toEqual(initial);

    const choices = async (term: string, fields: string[]) => {
      const permission = { params: { fields } };
      const filter = await workspaceCardSearchFilter(db, term, permission, {
        workspace: permission,
        runs: permission,
        scope: [],
      });
      const rows: Model[] = await db.getRepository('shipments').find({ filter, fields: ['id'], sort: ['id'] });
      return rows.map((row) => String(row.get('id')));
    };
    expect(await choices('1', ['shipment_number'])).toEqual(['20', '30']);
    expect(await choices('1', ['run_number'])).toEqual(['20']);
    expect(await choices('2', ['run_number'])).toEqual(['30']);
    expect(await choices('20', ['shipment_number'])).toEqual([]);
    expect(await choices('1', [])).toEqual([]);

    const links = db.getRepository('transport_run_shipments');
    const attach = (id: number, shipment: number) =>
      links.create({ values: { transport_run_id: id, shipment_id: shipment } });
    const shipments = db.getRepository<BelongsToManyRepository>('transport_runs.shipments', 104);
    await shipments.add(20);
    expect((await numbers()).get('104')).toBe(1);
    await shipments.remove(20);
    expect((await numbers()).has('104')).toBe(false);
    await shipments.add(20);
    expect((await numbers()).get('104')).toBe(1);
    const page = (overrides: Partial<Parameters<NocoBaseWorkspaceReadModel['findPage']>[0]> = {}) =>
      new NocoBaseWorkspaceReadModel(db).findPage({
        filter: {},
        scopeFilter: {},
        fields: ['id', 'run_number', 'shipment_number', 'run_created_at'],
        sort: [],
        page: 1,
        pageSize: 1,
        tripOrder: 'recent',
        tripFilter: 'all',
        ...overrides,
      });
    const result = await page();
    expect(result.rows.map((row) => row.id)).toEqual(['104:20', '102:20', '101:20']);
    expect(result.rows.map((row) => row.process_card_number)).toEqual([1, 1, 1]);
    const second = await page({ tripOrder: 'oldest', page: 2 });
    expect(second.rows.map((row) => row.id)).toEqual(['101:20', '102:20', '104:20']);
    expect(second.workspace.trips?.[0].runIds).toEqual(['101', '102', '104']);
    const restricted = await page({ fields: ['id'] });
    expect(restricted.workspace.trips?.[0].cardNumbers).toEqual({});
    expect(restricted.rows[0]).not.toHaveProperty('process_card_number');
    expect(result.workspace.trips).toEqual([
      {
        number: 1,
        cardNumbers: { '20': 1 },
        runIds: ['104', '102', '101'],
        shipmentCount: 1,
        vehicles: [4, 2, 1].map((n) => ({ id: String(100 + n), run_number: n, sourceIds: [], shipmentIds: ['20'] })),
      },
    ]);
    const processes = new ProcessMigration(migrationContext(db));
    await processes.up();
    await processes.up();
    await db.sequelize.transaction(async (transaction) => {
      const created = await processAnchor.run('101', () =>
        db.getRepository('transport_runs').create({ values: { run_number: 5 }, transaction }),
      );
      const newId = String(created.get('id'));
      expect((await readTripNumbers(db, transaction)).get(newId)).toBe(1);
      await db.getRepository('transport_runs').destroy({ filterByTk: newId, transaction });
    });
    await expect(
      db.sequelize.transaction(async (transaction) => {
        const runs = db.getRepository('transport_runs');
        const created = await creatingProcess.run({}, () =>
          runs.create({
            values: [{ run_number: 6 }, { run_number: 7 }, { run_number: 8 }],
            transaction,
          }),
        );
        const tripNumbers = await readTripNumbers(db, transaction);
        const ids = created.map((row: Model) => tripNumbers.get(String(row.get('id'))));
        expect(ids[0]).toBeGreaterThan(1);
        expect(ids).toEqual([ids[0], ids[0], ids[0]]);
        throw new Error('rollback batch');
      }),
    ).rejects.toThrow('rollback batch');
    expect(await db.getRepository('transport_runs').count()).toBe(4);
    const parents = db.getRepository('transport_run_parent_links');
    await parents.create({ values: { child_run_id: 103, parent_run_id: 101 } });
    expect((await numbers()).get('103')).toBe(1);
    await expect(attach(103, 20)).rejects.toThrow('новую карточку ДТ');
    expect(await links.count({ filter: { transport_run_id: 103, shipment_id: 20 } })).toBe(0);
    await parents.destroy({ filter: { child_run_id: 103 } });
    expect((await numbers()).get('103')).not.toBe(1);
    const afterDetach = (await numbers()).get('103');
    expect(afterDetach).toBeGreaterThan(2);
    await dates.up();
    const [registered] = await db.sequelize.query(`
      SELECT trip_number FROM logistics_process_dates
      WHERE created_at > NOW() - interval '1 minute' ORDER BY trip_number DESC LIMIT 1`);
    expect(registered).toEqual([{ trip_number: afterDetach }]);
    await db.sequelize.query('UPDATE transport_runs SET "updatedAt"=NOW() WHERE id=103');
    expect((await page()).rows.map((row) => row.id)).toEqual(['104:20', '102:20', '101:20']);
    await expect(
      db.sequelize.transaction(async (transaction) => {
        await links.create({ values: { transport_run_id: 102, shipment_id: 30 }, transaction });
        expect((await readTripNumbers(db, transaction)).get('103')).toBe(1);
        throw new Error('test rollback');
      }),
    ).rejects.toThrow('test rollback');
    expect((await numbers()).get('103')).toBe(afterDetach);
    await attach(102, 30);
    expect((await numbers()).get('103')).toBe(1);
    expect(await localNumbers('102', '103')).toEqual(
      new Map([
        ['20', 1],
        ['30', 2],
      ]),
    );
    const filtered = await page({ filter: { $or: [{ shipment_number: { $eq: 2 } }, { run_number: 999 }] } });
    expect(filtered.rows.map((row) => row.process_card_number)).toEqual([2, 2]);
    expect((await page({ filter: { shipment_number: 30 } })).rows).toEqual([]);
    const scoped = await page({ filter: { shipment_number: 2 }, scopeFilter: { shipment_number: 30 } });
    expect(scoped.workspace.trips?.[0].cardNumbers).toEqual({ '30': 2 });
    expect((await page({ filter: { shipment_number: 2 }, scopeFilter: { shipment_number: 20 } })).rows).toEqual([]);
    const descending = await page({ sort: ['-shipment_number'] });
    expect(
      descending.rows.filter((row) => String(row.id).startsWith('102:')).map((row) => row.process_card_number),
    ).toEqual([2, 1]);
    await links.destroy({ filter: { transport_run_id: 102, shipment_id: 30 } });
    expect(await localNumbers('103')).toEqual(new Map([['30', 1]]));
    expect(await localNumbers('102')).toEqual(new Map([['20', 1]]));
    const split = await numbers();
    expect(split.get('103')).toBeGreaterThan(2);
    expect(split.get('101')).toBe(1);
    await links.destroy({ filter: { transport_run_id: 101 } });
    expect((await numbers()).get('102')).toBe(1);
    expect((await numbers()).has('101')).toBe(false);
    await Promise.all([attach(101, 40), attach(103, 40)]);
    const joined = await numbers();
    expect(joined.get('101')).toBe(split.get('103'));
    expect(joined.get('103')).toBe(split.get('103'));
    await db.getRepository('shipments').destroy({ filterByTk: 40 });
    expect((await numbers()).has('101')).toBe(false);
    expect((await numbers()).get('103')).toBe(split.get('103'));
    await db.getRepository('transport_runs').destroy({ filterByTk: 102 });
    expect((await numbers()).has('102')).toBe(false);
    expect((await numbers()).get('104')).toBe(1);
  });

  async function createProcess(size: number) {
    await new Migration(migrationContext(db)).up();
    await new ProcessCardMigration(migrationContext(db)).up();
    await new ProcessMigration(migrationContext(db)).up();
    const card = await db.getRepository('shipments').create({ values: { shipment_number: 50 } });
    const shipmentId = String(card.get('id'));
    const runIds: string[] = [];
    for (let index = 0; index < size; index++) {
      const run = await db.getRepository('transport_runs').create({
        values: { run_number: 100 + index, shipments: [shipmentId] },
      });
      runIds.push(String(run.get('id')));
    }
    const numbers = await db.sequelize.transaction((transaction) => readTripNumbers(db, transaction));
    const number = numbers.get(runIds[0]);
    expect(number).toBeGreaterThan(0);
    expect(runIds.every((id) => numbers.get(id) === number)).toBe(true);
    return { runIds, shipmentId, number };
  }

  it.each([
    { size: 2, survivor: 1 },
    { size: 2, survivor: 0 },
    { size: 3, survivor: 2 },
  ])('сохраняет переписку у оставшегося ТС $survivor из $size при удалении общей ДТ', async ({ size, survivor }) => {
    const { runIds, shipmentId, number } = await createProcess(size);
    const context = { can: () => ({}) } as unknown as Context;
    const deletion = new DeleteWorkspaceShipments(new NocoBaseWorkspaceDeletion(db, context));
    const selection = { runIds: runIds.filter((_, index) => index !== survivor), shipmentIds: [shipmentId] };
    const preview = await deletion.previewSelection(selection);
    expect(preview.emptiedRuns.map(({ id }) => id)).toEqual([runIds[survivor]]);
    await deletion.executeSelection({ ...selection, expectedRevision: preview.revision });
    expect(transfers).toEqual([{ from: number, runId: runIds[survivor] }]);
    expect(await db.getRepository('transport_runs').findById(runIds[survivor])).toBeTruthy();
    const numbers = await db.sequelize.transaction((transaction) => readTripNumbers(db, transaction));
    expect(runIds.some((id) => numbers.has(id))).toBe(false);
  });

  it('согласует номера карточек в подтверждении удаления с доступом к рабочему списку', async () => {
    const { shipmentId, number } = await createProcess(1);
    const selection = { runIds: [], shipmentIds: [shipmentId] };
    async function preview(workspace: object | null) {
      const context = {
        state: {},
        get: () => '+00:00',
        can: ({ resource }: { resource: string }) => (resource === 'logistics_work_items' ? workspace : {}),
      } as unknown as Context;
      const deletion = new DeleteWorkspaceShipments(new NocoBaseWorkspaceDeletion(db, context));
      return (await deletion.previewSelection(selection)).shipments;
    }

    expect(await preview({})).toEqual([{ id: shipmentId, number: '1', processNumber: String(number) }]);
    expect(await preview(null)).toEqual([{ id: shipmentId, number: '50' }]);
    expect(await preview({ params: { fields: ['id'] } })).toEqual([{ id: shipmentId, number: '—' }]);
    expect(await preview({ params: { filter: { run_id: -1 } } })).toEqual([{ id: shipmentId, number: '—' }]);
  });

  it('сохраняет номер и общую переписку при замене последней ДТ новой в одной форме', async () => {
    const {
      runIds: [runId],
      shipmentId,
      number,
    } = await createProcess(1);
    await db.getRepository('transport_runs').update({
      filterByTk: runId,
      values: { shipments: [{ shipment_number: 51 }] },
      updateAssociationValues: ['shipments'],
    });
    const cards = await db.getRepository<BelongsToManyRepository>('transport_runs.shipments', runId).find();
    expect(cards).toHaveLength(1);
    expect(String(cards[0].get('id'))).not.toBe(shipmentId);
    const numbers = await db.sequelize.transaction((transaction) => readTripNumbers(db, transaction));
    expect(numbers.get(runId)).toBe(number);
    const assigned = await db.sequelize.transaction((transaction) => readProcessCardNumbers(db, transaction, [runId]));
    expect(assigned).toEqual(new Map([[String(cards[0].get('id')), 2]]));
    expect(transfers).toEqual([]);
  });

  it('проверяет реэкспорт после замены ДТ и откатывает запрещённую привязку', async () => {
    const parent = await createProcess(1);
    const child = await createProcess(1);
    const runId = child.runIds[0];
    await db.getRepository('transport_run_parent_links').create({
      values: { child_run_id: runId, parent_run_id: parent.runIds[0] },
    });
    const before = await db.sequelize.transaction((transaction) => readTripNumbers(db, transaction));
    const earlierTransfers = transfers.slice();
    await expect(
      db.getRepository('transport_runs').update({
        filterByTk: runId,
        values: { shipments: [parent.shipmentId] },
        updateAssociationValues: ['shipments'],
      }),
    ).rejects.toThrow('новую карточку ДТ');
    const cards = await db.getRepository<BelongsToManyRepository>('transport_runs.shipments', runId).find();
    expect(cards.map((card: Model) => String(card.get('id')))).toEqual([child.shipmentId]);
    expect(await db.sequelize.transaction((transaction) => readTripNumbers(db, transaction))).toEqual(before);
    expect(transfers).toEqual(earlierTransfers);
  });

  it('передаёт общее обсуждение на удаляемое ТС только при удалении всего процесса без ДТ', async () => {
    const runs = db.getRepository('transport_runs');
    const ids = await db.sequelize.transaction(async (transaction) => {
      const created = await creatingProcess.run({}, () =>
        runs.create({ values: [{ run_number: 201 }, { run_number: 202 }, { run_number: 203 }], transaction }),
      );
      return created.map((row: Model) => String(row.get('id')));
    });
    const number = await db.sequelize.transaction(async (tx) => (await readTripNumbers(db, tx)).get(ids[0]));
    expect(number).toBeGreaterThan(0);
    await runs.destroy({ filterByTk: ids.pop() });
    expect(transfers).toEqual([]);
    await expect(
      db.sequelize.transaction(async (transaction) => {
        await runs.destroy({ filterByTk: ids, transaction });
        expect(transfers).toHaveLength(1);
        expect(transfers[0]).toMatchObject({ from: number });
        expect(ids).toContain('runId' in transfers[0] && transfers[0].runId);
        throw new Error('rollback deletion');
      }),
    ).rejects.toThrow('rollback deletion');
    expect(await runs.count({ filter: { id: { $in: ids } } })).toBe(2);
    transfers.length = 0;
    const deletion = new DeleteWorkspaceShipments(
      new NocoBaseWorkspaceDeletion(db, { can: () => ({}) } as unknown as Context),
    );
    const selection = { processNumbers: [String(number)], runIds: [], shipmentIds: [] };
    const preview = await deletion.previewSelection(selection);
    await deletion.executeSelection({ ...selection, expectedRevision: preview.revision });
    expect(transfers).toHaveLength(1);
    expect(transfers[0]).toMatchObject({ from: number });
    expect(ids).toContain('runId' in transfers[0] && transfers[0].runId);
    expect(await runs.count({ filter: { id: { $in: ids } } })).toBe(0);
  });

  it('проверяет полный состав процесса при подтверждении и удаляет все его ТС и карточки', async () => {
    const { runIds, shipmentId, number } = await createProcess(2);
    const deletion = new DeleteWorkspaceShipments(
      new NocoBaseWorkspaceDeletion(db, { can: () => ({}) } as unknown as Context),
    );
    const selection = { processNumbers: [String(number)], runIds: [], shipmentIds: [] };
    const first = await deletion.previewSelection(selection);
    expect(first.runs).toHaveLength(2);
    expect(first.shipments).toEqual([{ id: shipmentId, number: '1', processNumber: String(number) }]);
    const added = await db.getRepository('shipments').create({ values: { shipment_number: 52 } });
    const newCard = String(added.get('id'));
    await db.getRepository<BelongsToManyRepository>('transport_runs.shipments', runIds[1]).add(newCard);
    await expect(deletion.executeSelection({ ...selection, expectedRevision: first.revision })).rejects.toMatchObject({
      code: 'SELECTION_CHANGED',
    });
    const updated = await deletion.previewSelection(selection);
    expect(updated.runs).toHaveLength(2);
    expect(updated.shipments).toHaveLength(2);
    await deletion.executeSelection({ ...selection, expectedRevision: updated.revision });
    expect(await db.getRepository('transport_runs').count({ filter: { id: { $in: runIds } } })).toBe(0);
    expect(await db.getRepository('shipments').count({ filter: { id: { $in: [shipmentId, newCard] } } })).toBe(0);
    await expect(deletion.previewSelection(selection)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

it('переименовывает только исходные заголовки, сохраняя значение и настройки пользователя', () => {
  const node = { uid: 'lclogworkcol6', use: 'TableColumnModel', props: { title: 'Поставка', value: 'Поставка' } };
  expect(processLabels(node)?.props).toEqual({ title: 'Карточка ДТ', value: 'Поставка' });
  expect(processLabels({ ...node, props: { title: 'Мой раздел' } })).toBeUndefined();
});
