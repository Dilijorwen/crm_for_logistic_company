/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import {
  createMockDatabase,
  type BelongsToManyRepository,
  type BelongsToRepository,
  type Model,
  type Database,
  type Filter,
  type HasManyRepository,
} from '@nocobase/database';
import type { Plugin } from '@nocobase/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CaptureLogisticsSnapshot } from '../../../application/logistics/CaptureLogisticsSnapshot';
import { LogisticsSnapshotStore } from '../../../application/logistics/LogisticsSnapshotStore';
import { NormalizeShipmentNumericFields } from '../../../application/logistics/NormalizeShipmentNumericFields';
import { RecordLogisticsCreated } from '../../../application/logistics/RecordLogisticsCreated';
import { RecordLogisticsFieldChanges } from '../../../application/logistics/RecordLogisticsFieldChanges';
import { RecordLogisticsRelationChange } from '../../../application/logistics/RecordLogisticsRelationChange';
import { WriteLogisticsHistory } from '../../../application/logistics/WriteLogisticsHistory';
import {
  logisticsReverseShipmentAssociationFields,
  shipmentChineseClientsField,
} from '../../../infrastructure/metadata/LogisticsAssociationFields';
import { NocoBaseLogisticsRepository } from '../../../infrastructure/persistence/nocobase/NocoBaseLogisticsRepository';
import { SynchronizeShipmentChineseClients } from '../../../application/logistics/SynchronizeShipmentChineseClients';
import { NocoBaseShipmentChineseClientsRepository } from '../../../infrastructure/persistence/nocobase/NocoBaseShipmentChineseClientsRepository';
import { ShipmentChineseClientHooks } from '../ShipmentChineseClientHooks';
import { LogisticsHooks, type LogisticsHookActions } from '../LogisticsHooks';
import transportRuns from '../../../collections/transportRuns';

interface HistoryRow {
  event_type: string;
  field_name: string | null;
  old_value: string | null;
  new_value: string | null;
}

function historyFields(entityForeignKey: string) {
  return [
    { type: 'bigInt', name: entityForeignKey, allowNull: false },
    { type: 'string', name: 'event_type', allowNull: false },
    { type: 'string', name: 'field_name' },
    { type: 'string', name: 'field_label' },
    { type: 'text', name: 'old_value' },
    { type: 'text', name: 'new_value' },
  ];
}

function reverseShipmentField(collectionName: string) {
  const definition = logisticsReverseShipmentAssociationFields.find((item) => item.collectionName === collectionName);
  if (!definition) {
    throw new Error(`Reverse shipment field is not defined for ${collectionName}.`);
  }
  return definition.field;
}

function registerCollections(db: Database): void {
  if (!transportRuns.fields) throw new Error('Missing transport run fields');
  db.collection({ name: 'roles', fields: [{ type: 'string', name: 'title' }] });
  db.collection({
    name: 'users',
    titleField: 'nickname',
    fields: [
      { type: 'string', name: 'nickname' },
      { type: 'belongsToMany', name: 'roles', target: 'roles', through: 'rolesUsers' },
    ],
  });
  db.collection({
    name: 'transport_run_shipments',
    timestamps: false,
  });
  db.collection({
    name: 'vehicles',
    titleField: 'registration_number',
    fields: [{ type: 'string', name: 'registration_number' }],
  });
  db.collection({
    name: 'departure_cities',
    titleField: 'name',
    fields: [{ type: 'string', name: 'name' }],
  });
  db.collection({
    name: 'chinese_clients',
    titleField: 'name',
    fields: [{ type: 'string', name: 'name' }, reverseShipmentField('chinese_clients')],
  });
  db.collection({
    name: 'our_companies',
    titleField: 'name',
    fields: [{ type: 'string', name: 'name' }, reverseShipmentField('our_companies')],
  });
  db.collection({
    name: 'transport_runs',
    fields: [
      ...transportRuns.fields.filter(({ name }) =>
        ['manager_id', 'manager', 'managers', 'declarant_id', 'declarant', 'declarants'].includes(name),
      ),
      { type: 'integer', name: 'run_number' },
      { type: 'string', name: 'transport_type' },
      { type: 'integer', name: 'vehicle_id', isForeignKey: true },
      {
        type: 'belongsTo',
        name: 'vehicle',
        target: 'vehicles',
        foreignKey: 'vehicle_id',
        uiSchema: { title: 'Транспортное средство' },
      },
      { type: 'virtual', name: 'registration_number_input' },
      { type: 'integer', name: 'departure_city_id', isForeignKey: true },
      {
        type: 'belongsTo',
        name: 'departure_city',
        target: 'departure_cities',
        foreignKey: 'departure_city_id',
        uiSchema: { title: 'Город отправления' },
      },
      {
        type: 'belongsToMany',
        name: 'shipments',
        target: 'shipments',
        through: 'transport_run_shipments',
        foreignKey: 'transport_run_id',
        otherKey: 'shipment_id',
      },
    ],
  });
  db.collection({
    name: 'shipments',
    fields: [
      { type: 'integer', name: 'shipment_number' },
      {
        type: 'string',
        name: 'status',
        defaultValue: 'queue',
        uiSchema: {
          title: 'Статус',
          enum: [
            { value: 'queue', label: 'В очереди' },
            { value: 'in_work', label: 'В работе' },
          ],
        },
      },
      { type: 'integer', name: 'chinese_client_id', isForeignKey: true },
      shipmentChineseClientsField,
      { type: 'integer', name: 'company_id', isForeignKey: true },
      {
        type: 'belongsTo',
        name: 'company',
        target: 'our_companies',
        foreignKey: 'company_id',
        uiSchema: { title: 'Наша компания' },
      },
      { type: 'string', name: 'invoice_number', uiSchema: { title: 'Номер инвойса' } },
      { type: 'string', name: 'application_number', uiSchema: { title: 'Номер заявления' } },
      { type: 'string', name: 'declaration_number', uiSchema: { title: 'Номер декларации' } },
      { type: 'double', name: 'invoice_value', uiSchema: { title: 'Стоимость по инвойсу' } },
      { type: 'boolean', name: 'documents_in_badis', uiSchema: { title: 'Документы в БАДИС' } },
    ],
  });
  db.collection({
    name: 'transport_run_history',
    createdAt: true,
    fields: historyFields('transport_run_id'),
  });
  db.collection({
    name: 'shipment_history',
    createdAt: true,
    fields: historyFields('shipment_id'),
  });
}

async function historyRows(db: Database, collection: string, filter: Filter): Promise<HistoryRow[]> {
  const records = await db.getRepository(collection).find({ filter, sort: ['createdAt', 'id'] });
  return records.map((record: Model) => record.toJSON() as HistoryRow);
}

describe('Logistics history database integration', () => {
  let db: Database;

  beforeEach(async () => {
    db = await createMockDatabase();
    await db.clean({ drop: true });
    registerCollections(db);
    await db.sync();
  });

  afterEach(async () => {
    await db.close();
  });

  async function registerHistoryHooks() {
    const plugin = { db } as Plugin;
    const repository = new NocoBaseLogisticsRepository(plugin);
    const logger = { warn: vi.fn(), error: vi.fn() };
    const snapshots = new LogisticsSnapshotStore();
    const history = new WriteLogisticsHistory(repository, logger);
    let nextNumber = 0;
    const vehicle = await db.getRepository('vehicles').create({ values: { registration_number: 'AB123CD' } });
    const actions = {
      assignNumber: {
        execute: vi.fn(async (input: { isNewRecord: boolean; currentNumber: unknown }) =>
          input.isNewRecord ? ++nextNumber : input.currentNumber,
        ),
      },
      resolveRunVehicle: {
        execute: vi.fn(async () => ({ vehicleId: vehicle.get('id'), registrationNumber: 'AB123CD' })),
      },
      captureSnapshot: new CaptureLogisticsSnapshot(repository, snapshots, logger),
      normalizeShipmentNumericFields: new NormalizeShipmentNumericFields(),
      recordCreated: new RecordLogisticsCreated(repository, history, logger),
      recordFieldChanges: new RecordLogisticsFieldChanges(repository, snapshots, history, logger),
      recordRelationChange: new RecordLogisticsRelationChange(repository, history),
      validateRunParents: { execute: vi.fn(async () => undefined) },
      validateShipmentContract: { execute: vi.fn(async () => undefined) },
      validateShipmentDeletion: { execute: vi.fn(async () => undefined) },
    } as unknown as LogisticsHookActions;
    new LogisticsHooks(plugin, repository, actions).register();
    new ShipmentChineseClientHooks(
      plugin,
      new SynchronizeShipmentChineseClients(new NocoBaseShipmentChineseClientsRepository(db)),
    ).register();
  }

  async function createEmployee(nickname: string, ...titles: string[]) {
    const roles = [];
    for (const title of titles) {
      const repo = db.getRepository('roles');
      const role = (await repo.findOne({ filter: { title } })) || (await repo.create({ values: { title } }));
      roles.push(role.get('id'));
    }
    return db.getRepository('users').create({ values: { nickname, roles } });
  }

  it('checks assigned roles for primary and additional employees, including direct writes', async () => {
    await registerHistoryHooks();
    const runs = db.getRepository('transport_runs');
    const manager = (await createEmployee('Первый', 'Менеджер')).get('id');
    const declarant = (await createEmployee('Второй', 'Другая', 'Декларант')).get('id');
    const intern = (await createEmployee('Третий', 'Менеджер-стажёр')).get('id');
    const unassigned = (await createEmployee('Четвёртый')).get('id');
    const base = { registration_number_input: 'AB124CD', transport_type: 'road' };
    const managerError = /ролью «Менеджер» или «Декларант»/;
    const declarantError = /ролью «Декларант»/;
    await expect(runs.create({ values: { ...base, manager_id: intern } })).rejects.toThrow(managerError);
    await expect(runs.create({ values: { ...base, declarant: { id: manager } } })).rejects.toThrow(declarantError);
    await expect(runs.create({ values: { ...base, managers: [manager, unassigned] } })).rejects.toThrow(managerError);
    await expect(runs.create({ values: { ...base, declarants: [manager] } })).rejects.toThrow(declarantError);
    expect(await runs.count()).toBe(0);
    const run = await runs.create({
      values: { ...base, manager_id: declarant, managers: [manager], declarant_id: declarant },
    });
    const id = run.get('id');
    await expect(runs.update({ filterByTk: id, values: { manager: { id: unassigned } } })).rejects.toThrow(
      managerError,
    );
    await expect(db.getRepository<BelongsToRepository>('transport_runs.declarant', id).set(manager)).rejects.toThrow(
      declarantError,
    );
    await expect(
      db.getRepository<BelongsToManyRepository>('transport_runs.declarants', id).add(manager),
    ).rejects.toThrow(declarantError);

    await db.getRepository<BelongsToManyRepository>('users.roles', declarant).set([]);
    await db.getRepository<BelongsToManyRepository>('users.roles', manager).set([]);
    await runs.update({
      filterByTk: id,
      values: { manager: { id: declarant }, managers: [manager], transport_type: 'rail' },
    });
    expect((await runs.findOne({ filterByTk: id, appends: ['managers'] })).toJSON()).toMatchObject({
      manager_id: declarant,
      declarant_id: declarant,
      managers: [{ id: manager }],
      transport_type: 'rail',
    });
    await runs.update({ filterByTk: id, values: { manager: null, managers: [], declarant: null } });
    await expect(runs.update({ filterByTk: id, values: { manager_id: declarant } })).rejects.toThrow(managerError);
  });

  it('stores one primary per role independently of additional users, including explicit clears', async () => {
    await registerHistoryHooks();
    const runs = db.getRepository('transport_runs');
    const ids = [];
    for (const nickname of ['Первый', 'Второй', 'Третий'])
      ids.push((await createEmployee(nickname, 'Декларант')).get('id'));
    const [one, two, three] = ids;
    const run = await runs.create({
      values: {
        registration_number_input: 'AB124CD',
        transport_type: 'road',
        manager: { id: one },
        declarant: { id: two },
        managers: [two, three],
        declarants: [one, three],
      },
    });
    const filterByTk = run.get('id');
    const read = async () =>
      (await runs.findOne({ filterByTk, appends: ['manager', 'managers', 'declarant', 'declarants'] })).toJSON();
    expect(await read()).toMatchObject({
      manager: { id: one },
      declarant: { id: two },
      managers: expect.arrayContaining([expect.objectContaining({ id: two }), expect.objectContaining({ id: three })]),
      declarants: expect.arrayContaining([expect.objectContaining({ id: three })]),
    });
    await runs.update({ filterByTk, values: { manager: null, declarant: { id: one }, declarants: [three] } });
    const updated = await read();
    expect(updated).toMatchObject({ manager: null, declarant: { id: one }, declarants: [{ id: three }] });
    expect(updated.managers).toHaveLength(2);
    const history = await historyRows(db, 'transport_run_history', { transport_run_id: filterByTk });
    expect(history).toContainEqual(expect.objectContaining({ field_name: 'declarant', new_value: 'Первый' }));
  });

  it.each(['manager', 'declarant'] as const)(
    'rejects duplicate %s assignments through either field and direct links',
    async (role) => {
      await registerHistoryHooks();
      const runs = db.getRepository('transport_runs');
      const one = (await createEmployee('Первый', 'Декларант')).get('id');
      const two = (await createEmployee('Второй', 'Декларант')).get('id');
      const base = { registration_number_input: 'AB124CD', transport_type: 'road' };
      const extra = role + 's';
      const message =
        role === 'manager' ? /основным и дополнительным менеджером/ : /основным и дополнительным декларантом/;
      await expect(runs.create({ values: { ...base, [role]: { id: one }, [extra]: [String(one)] } })).rejects.toThrow(
        message,
      );
      expect(await runs.count()).toBe(0);
      const run = await runs.create({ values: { ...base, [role]: { id: one }, [extra]: [two] } });
      const id = run.get('id');
      const update = (values: Record<string, unknown>) => runs.update({ filterByTk: id, values });
      await expect(update({ [role]: { id: two } })).rejects.toThrow(message);
      await expect(update({ [extra]: [two, one] })).rejects.toThrow(message);
      const links = db.getRepository<BelongsToManyRepository>('transport_runs.' + extra, id);
      await expect(links.add(one)).rejects.toThrow(message);
      const primary = db.getRepository<BelongsToRepository>('transport_runs.' + role, id);
      await expect(primary.set(two)).rejects.toThrow(message);
      const read = async () => (await runs.findOne({ filterByTk: id, appends: [role, extra] })).toJSON();
      expect(await read()).toMatchObject({ [role]: { id: one }, [extra]: [{ id: two }] });
      await update({ [role]: { id: two }, [extra]: [one] });
      expect(await read()).toMatchObject({ [role]: { id: two }, [extra]: [{ id: one }] });
      await update({ [role]: null, [extra]: [one, two] });
      expect((await read())[extra]).toHaveLength(2);
    },
  );

  it('keeps declarations, surviving assignments and history when an employee leaves', async () => {
    await registerHistoryHooks();
    const users = db.getRepository('users');
    const first = await createEmployee('Первый', 'Декларант');
    const second = await createEmployee('Второй', 'Менеджер');
    const run = await db.getRepository('transport_runs').create({
      values: { registration_number_input: 'AB123CD', transport_type: 'road' },
    });
    const shipments = db.getRepository<BelongsToManyRepository>('transport_runs.shipments', run.get('id'));
    const client = await db.getRepository('chinese_clients').create({ values: { name: 'Клиент' } });
    const shipment = await shipments.create({ values: { invoice_number: 'INV-1', chinese_client: client.get('id') } });
    const managers = db.getRepository<BelongsToManyRepository>('transport_runs.managers', run.get('id'));
    const declarants = db.getRepository<BelongsToManyRepository>('transport_runs.declarants', run.get('id'));
    await managers.add([first.get('id'), second.get('id')]);
    await declarants.add(first.get('id'));
    await expect(
      db.sequelize.transaction(async (transaction) => {
        await users.destroy({ filterByTk: first.get('id'), transaction });
        throw new Error('Cancel dismissal');
      }),
    ).rejects.toThrow('Cancel dismissal');
    expect(await managers.count()).toBe(2);
    expect(await declarants.count()).toBe(1);

    await users.destroy({ filterByTk: first.get('id') });
    expect((await managers.find()).map((user: Model) => user.get('nickname'))).toEqual(['Второй']);
    expect(await declarants.count()).toBe(0);
    await users.destroy({ filterByTk: second.get('id') });
    expect(await managers.count()).toBe(0);
    await db.getRepository('shipments').update({ filterByTk: shipment.get('id'), values: { invoice_number: 'INV-2' } });
    expect((await shipments.find()).map((row: Model) => row.get('invoice_number'))).toEqual(['INV-2']);
    const history = await historyRows(db, 'transport_run_history', { transport_run_id: run.get('id') });
    const removed = history.filter((row) => row.event_type.endsWith('_removed'));
    expect(removed.map((row) => [row.event_type, row.old_value]).sort()).toEqual([
      ['declarant_removed', 'Первый'],
      ['manager_removed', 'Второй'],
      ['manager_removed', 'Первый'],
    ]);
  });

  it('persists complete field history for both runs and shipments', async () => {
    await registerHistoryHooks();
    const firstCity = await db.getRepository('departure_cities').create({ values: { name: 'Суйфэньхэ' } });
    const secondCity = await db.getRepository('departure_cities').create({ values: { name: 'Хуньчунь' } });
    const client = await db.getRepository('chinese_clients').create({ values: { name: 'Клиент' } });
    const firstCompany = await db.getRepository('our_companies').create({ values: { name: 'Компания' } });
    const secondCompany = await db.getRepository('our_companies').create({ values: { name: 'Компания' } });

    const run = await db.getRepository('transport_runs').create({
      values: {
        registration_number_input: 'AB123CD',
        transport_type: 'road',
        departure_city_id: firstCity.get('id'),
      },
    });
    await db.getRepository('transport_runs').update({
      filterByTk: run.get('id'),
      values: { departure_city: { id: secondCity.get('id') } },
    });

    const shipment = await db.getRepository('shipments').create({
      values: {
        chinese_client_id: client.get('id'),
        company_id: firstCompany.get('id'),
        invoice_number: 'INV-OLD',
        application_number: 'ЗВ-OLD',
        invoice_value: '1,0',
        documents_in_badis: false,
      },
    });
    const createdShipment = await db.getRepository('shipments').findOne({ filterByTk: shipment.get('id') });
    expect(createdShipment?.get('invoice_value')).toBe(1);
    expect(createdShipment?.get('shipment_number')).toBeGreaterThan(0);
    const secondClient = await db.getRepository('chinese_clients').create({ values: { name: 'Второй клиент' } });
    await db.getRepository('shipments').update({
      filterByTk: shipment.get('id'),
      values: { chinese_client: [client.get('id'), secondClient.get('id')] },
    });
    const multiple = await db
      .getRepository('shipments')
      .findOne({ filterByTk: shipment.get('id'), appends: ['chinese_client'] });
    expect(multiple.get('chinese_client')).toHaveLength(2);
    expect(
      await db.getRepository<BelongsToManyRepository>('chinese_clients.shipments', secondClient.get('id')).count(),
    ).toBe(1);
    await expect(
      db
        .getRepository('shipments')
        .update({ filterByTk: shipment.get('id'), values: { chinese_client: [client.get('id'), 999999] } }),
    ).rejects.toMatchObject({ status: 400 });
    expect(
      (
        await db.getRepository('shipments').findOne({ filterByTk: shipment.get('id'), appends: ['chinese_client'] })
      ).get('chinese_client'),
    ).toHaveLength(2);
    await db
      .getRepository('shipments')
      .update({ filterByTk: shipment.get('id'), values: { chinese_client: [secondClient.get('id')] } });
    expect(await db.getRepository<BelongsToManyRepository>('chinese_clients.shipments', client.get('id')).count()).toBe(
      0,
    );
    await db
      .getRepository('shipments')
      .update({ filterByTk: shipment.get('id'), values: { chinese_client: [client.get('id')] } });
    const clientShipments = await db
      .getRepository<BelongsToManyRepository>('chinese_clients.shipments', client.get('id'))
      .find();
    const companyShipments = await db
      .getRepository<HasManyRepository>('our_companies.shipments', firstCompany.get('id'))
      .find();
    expect(clientShipments.map((record: Model) => record.get('id'))).toEqual([shipment.get('id')]);
    expect(companyShipments.map((record: Model) => record.get('id'))).toEqual([shipment.get('id')]);
    await db.getRepository('shipments').update({
      filterByTk: shipment.get('id'),
      values: {
        company: { id: secondCompany.get('id') },
        status: 'in_work',
        invoice_number: 'INV-NEW',
        declaration_number: 'ДТ-NEW',
        invoice_value: '2.5',
        documents_in_badis: true,
      },
    });
    const updatedShipment = await db.getRepository('shipments').findOne({ filterByTk: shipment.get('id') });
    expect(updatedShipment?.get('invoice_value')).toBe(2.5);
    expect(updatedShipment?.get('shipment_number')).toBeGreaterThan(0);

    const relatedShipment = await db
      .getRepository<BelongsToManyRepository>('transport_runs.shipments', run.get('id'))
      .create({
        values: {
          chinese_client: client.get('id'),
          company: firstCompany.get('id'),
          invoice_number: 'INV-MANAGER',
          application_number: 'ЗВ-MANAGER',
        },
        whitelist: ['chinese_client', 'company', 'invoice_number', 'application_number'],
      });
    const persistedRelatedShipment = await db
      .getRepository('shipments')
      .findOne({ filterByTk: relatedShipment.get('id') });
    expect(persistedRelatedShipment?.get('shipment_number')).toBeGreaterThan(0);
    expect(await historyRows(db, 'shipment_history', { shipment_id: relatedShipment.get('id') })).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          event_type: 'field_initialized',
          field_name: 'invoice_number',
          new_value: 'INV-MANAGER',
        }),
      ]),
    );

    const runHistory = await historyRows(db, 'transport_run_history', { transport_run_id: run.get('id') });
    const shipmentHistory = await historyRows(db, 'shipment_history', { shipment_id: shipment.get('id') });
    expect(runHistory).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ event_type: 'field_initialized', field_name: 'vehicle', new_value: 'AB123CD' }),
        expect.objectContaining({
          event_type: 'field_changed',
          field_name: 'departure_city',
          old_value: 'Суйфэньхэ',
          new_value: 'Хуньчунь',
        }),
      ]),
    );
    expect(shipmentHistory).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          event_type: 'field_changed',
          field_name: 'chinese_client',
          new_value: 'Второй клиент',
        }),
        expect.objectContaining({
          event_type: 'field_changed',
          field_name: 'chinese_client',
          old_value: 'Клиент',
          new_value: null,
        }),
        expect.objectContaining({ event_type: 'field_initialized', field_name: 'status', new_value: 'В очереди' }),
        expect.objectContaining({
          event_type: 'field_initialized',
          field_name: 'invoice_number',
          new_value: 'INV-OLD',
        }),
        expect.objectContaining({
          event_type: 'field_initialized',
          field_name: 'invoice_value',
          new_value: '1',
        }),
        expect.objectContaining({
          event_type: 'field_initialized',
          field_name: 'documents_in_badis',
          new_value: 'false',
        }),
        expect.objectContaining({
          event_type: 'field_changed',
          field_name: 'status',
          old_value: 'В очереди',
          new_value: 'В работе',
        }),
        expect.objectContaining({
          event_type: 'field_changed',
          field_name: 'invoice_number',
          old_value: 'INV-OLD',
          new_value: 'INV-NEW',
        }),
        expect.objectContaining({
          event_type: 'field_changed',
          field_name: 'invoice_value',
          old_value: '1',
          new_value: '2.5',
        }),
        expect.objectContaining({
          event_type: 'field_changed',
          field_name: 'documents_in_badis',
          old_value: 'false',
          new_value: 'true',
        }),
        expect.objectContaining({
          event_type: 'field_changed',
          field_name: 'company',
          old_value: `Компания (ID: ${String(firstCompany.get('id'))})`,
          new_value: `Компания (ID: ${String(secondCompany.get('id'))})`,
        }),
      ]),
    );

    const context = { action: { resourceName: 'transport_runs', params: { workspaceUnified: true } } };
    const runs = db.getRepository('transport_runs');
    const combined = await runs.create({
      context,
      updateAssociationValues: ['shipments'],
      values: {
        transport_type: 'road',
        registration_number_input: 'AB123CD',
        shipments: [{ chinese_client: [client.get('id'), secondClient.get('id')], company: firstCompany.get('id') }],
      },
    });
    const linked = db.getRepository<BelongsToManyRepository>('transport_runs.shipments', combined.get('id'));
    const [created] = await linked.find({ appends: ['chinese_client'] });
    expect(created.get('status')).toBe('queue');
    expect(created.get('chinese_client')).toHaveLength(2);
    await runs.update({
      context,
      filterByTk: combined.get('id'),
      updateAssociationValues: ['shipments'],
      values: {
        departure_city: secondCity.get('id'),
        shipments: [
          { id: created.get('id'), invoice_number: 'INV-COMBINED', chinese_client: [secondClient.get('id')] },
        ],
      },
    });
    const [updated] = await linked.find({ appends: ['chinese_client'] });
    expect(updated.get('invoice_number')).toBe('INV-COMBINED');
    expect(updated.get('chinese_client_id')).toBe(secondClient.get('id'));
    expect(updated.get('chinese_client')).toHaveLength(1);
    expect(await historyRows(db, 'shipment_history', { shipment_id: updated.get('id') })).toEqual(
      expect.arrayContaining([expect.objectContaining({ field_name: 'invoice_number', new_value: 'INV-COMBINED' })]),
    );
    await expect(
      runs.update({
        context,
        filterByTk: combined.get('id'),
        updateAssociationValues: ['shipments'],
        values: {
          departure_city: firstCity.get('id'),
          shipments: [{ id: created.get('id'), chinese_client: [999999] }],
        },
      }),
    ).rejects.toMatchObject({ status: 400 });
    expect((await runs.findOne({ filterByTk: combined.get('id') })).get('departure_city_id')).toBe(
      secondCity.get('id'),
    );
  });
});
