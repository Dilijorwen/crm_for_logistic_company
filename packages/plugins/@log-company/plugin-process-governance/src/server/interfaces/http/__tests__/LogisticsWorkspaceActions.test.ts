/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import actions from '@nocobase/actions';
import type { Context, Next } from '@nocobase/actions';
import { createMockDatabase } from '@nocobase/database';
import type { BelongsToManyRepository, Database, Model } from '@nocobase/database';
import type { Plugin } from '@nocobase/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import logisticsWorkItems from '../../../collections/logisticsWorkItems';
import shipmentDefinition from '../../../collections/shipments';
import { shipmentChineseClientsField } from '../../../infrastructure/metadata/LogisticsAssociationFields';
import { LogisticsWorkspaceActions } from '../LogisticsWorkspaceActions';
import { NocoBaseWorkspaceReadModel } from '../../../infrastructure/read-model/NocoBaseWorkspaceReadModel';

type Handler = (context: Context, next: Next) => Promise<void>;
interface Permission {
  params?: {
    fields?: string[];
    appends?: string[];
    except?: string[];
    whitelist?: string[];
    blacklist?: string[];
    filter?: Record<string, unknown>;
  };
}

describe('logistics workspace authorization and live search', () => {
  let db: Database;
  let authorize: Handler;
  let search: Handler;
  let groupedList: Handler;
  let update: Handler;

  beforeEach(async () => {
    db = await createMockDatabase({ dialect: 'sqlite', storage: ':memory:' });
    db.collection({
      name: 'transport_runs',
      fields: [
        { type: 'integer', name: 'run_number' },
        { type: 'string', name: 'transport_type' },
        { type: 'string', name: 'registration_number_input' },
      ],
    });
    db.collection({ name: 'chinese_clients', fields: [{ type: 'string', name: 'name' }] });
    db.collection({
      name: 'shipments',
      fields: [
        ...(shipmentDefinition.fields || []).filter((field) =>
          ['string', 'text', 'double', 'boolean', 'dateOnly'].includes(field.type),
        ),
        shipmentChineseClientsField,
      ],
    });
    db.collection({
      name: 'transport_run_shipments',
      fields: [
        { type: 'bigInt', name: 'transport_run_id' },
        { type: 'bigInt', name: 'shipment_id' },
      ],
    });
    db.collection({ ...logisticsWorkItems, view: false });
    await db.sync();
    await db.getRepository('transport_runs').create({
      values: [
        { id: 10, run_number: 30 },
        { id: 11, run_number: 31 },
      ],
    });
    await db.getRepository('shipments').create({
      values: [
        { id: 100, status: 'queue', ntm_export_declaration_required: false },
        { id: 101, status: 'release', ntm_export_declaration_required: false },
      ],
    });
    await db.getRepository('transport_run_shipments').create({
      values: [
        { transport_run_id: 10, shipment_id: 100 },
        { transport_run_id: 10, shipment_id: 101 },
        { transport_run_id: 11, shipment_id: 100 },
      ],
    });
    await db.getRepository('logistics_work_items').create({
      values: [
        {
          id: '10:100',
          run_id: 10,
          run_created_at: new Date('2026-11-18T02:00:00Z'),
          shipment_id: 100,
          shipment_created_at: new Date('2026-11-16T15:30:00Z'),
          run_number: 30,
          transport_type: 'road',
          shipment_number: 100,
          process_card_number: 2,
          registration_number: 'AB123',
          manager_comment: 'Скрытая заметка',
          additional_check_response_deadline: '2026-12-10',
          additional_check_response_deadline_60_days: '2027-01-29',
          status: 'queue',
        },
        {
          id: '10:101',
          process_card_number: 1,
          run_id: 10,
          run_created_at: new Date('2026-11-18T02:00:00Z'),
          shipment_id: 101,
          run_number: 30,
          registration_number: 'AB123',
          status: 'release',
        },
        {
          id: '11:100',
          process_card_number: 2,
          run_id: 11,
          run_created_at: new Date('2026-11-17T02:00:00Z'),
          shipment_id: 100,
          shipment_created_at: new Date('2026-11-16T15:30:00Z'),
          run_number: 31,
          transport_type: 'sea',
          registration_number: 'CD456',
          status: 'queue',
        },
        {
          id: '10:0',
          run_id: 10,
          run_created_at: new Date('2026-11-18T02:00:00Z'),
          shipment_id: null,
          run_number: 30,
          registration_number: 'EF789',
        },
      ],
    });
    const plugin = {
      db,
      app: {
        resourceManager: {
          use(handler: Handler) {
            authorize = handler;
          },
          define(definition: { actions: { list: Handler; searchCurrentCollection: Handler; update: Handler } }) {
            search = definition.actions.searchCurrentCollection;
            groupedList = definition.actions.list;
            update = definition.actions.update;
          },
        },
      },
    } as unknown as Plugin;
    new LogisticsWorkspaceActions(plugin, new NocoBaseWorkspaceReadModel(db)).register();
  });

  afterEach(async () => {
    await db.close();
  });

  function context(params: Record<string, unknown> = {}, permissions: Record<string, Permission | null> = {}) {
    return {
      db,
      state: {},
      get: () => '+00:00',
      can: ({ resource, action }: { resource: string; action: string }) => {
        const key = `${resource}:${action}`;
        return key in permissions ? permissions[key] : resource in permissions ? permissions[resource] : {};
      },
      permission: { can: {} },
      action: {
        resourceName: 'logistics_work_items',
        actionName: 'list',
        params: { resourceName: 'logistics_work_items', paginate: false, ...params },
      },
      throw(status: number, message: string) {
        throw Object.assign(new Error(message), { status });
      },
    } as unknown as Context;
  }

  async function list(ctx: Context) {
    await authorize(ctx, () => actions.list(ctx, async () => undefined));
    return (ctx.body as Model[]).map((row) => row.toJSON());
  }

  async function find(ctx: Context) {
    ctx.action.actionName = 'searchCurrentCollection';
    await authorize(ctx, () => search(ctx, async () => undefined));
    return (ctx.body as Model[]).map((row) => row.toJSON());
  }

  it('finds a shipment by either selected client, including an exact name filter', async () => {
    const first = await db.getRepository('chinese_clients').create({ values: { name: 'Клиент А' } });
    const second = await db.getRepository('chinese_clients').create({ values: { name: 'Клиент Б' } });
    await db
      .getRepository<BelongsToManyRepository>('shipments.chinese_client', 100)
      .set([first.get('id'), second.get('id')]);
    for (const name of ['Клиент А', 'Клиент Б']) {
      const rows = await list(context({ filter: { chinese_client_name: { $eq: name } } }));
      expect(rows.map((row) => row.id).sort()).toEqual(['10:100', '11:100']);
    }
    expect(await list(context({ filter: { chinese_client_name: { $eq: 'Другой клиент' } } }))).toEqual([]);
  });

  it('исключает ДТ целиком при совпадении одного из нескольких клиентов, в том числе в группе условий', async () => {
    const clients = db.getRepository('chinese_clients');
    const first = await clients.create({ values: { name: 'Клиент А' } });
    const second = await clients.create({ values: { name: 'Клиент Б' } });
    await db
      .getRepository<BelongsToManyRepository>('shipments.chinese_client', 100)
      .set([first.get('id'), second.get('id')]);
    await db.getRepository<BelongsToManyRepository>('shipments.chinese_client', 101).set([second.get('id')]);
    for (const condition of [{ $notIncludes: 'ент А' }, { $ne: 'Клиент А' }, { $notIn: ['Клиент А'] }]) {
      const filter = { $and: [{ run_number: { $in: [30, 31] } }, { chinese_client_name: condition }] };
      const rows = await list(context({ filter }));
      expect(rows.map((row) => row.id).filter((id) => !String(id).endsWith(':0'))).toEqual(['10:101']);
    }
    const exclude = { chinese_client_name: { $notIncludes: 'Клиент А' } };
    expect(
      (await list(context({ filter: { $or: [exclude, { run_number: 31 }] } }))).map((row) => row.id).sort(),
    ).toEqual(['10:101', '11:100']);
    await expect(
      list(context({ filter: exclude }, { shipments: { params: { except: ['chinese_client'] } } })),
    ).rejects.toMatchObject({ status: 403 });
  });

  it('подбирает ДТ по видимому номеру до пагинации и не расширяет права или заданный фильтр', async () => {
    db.getCollection('shipments').setField('runs', {
      type: 'belongsToMany',
      target: 'transport_runs',
      through: 'transport_run_shipments',
      foreignKey: 'shipment_id',
      otherKey: 'transport_run_id',
    });
    await db
      .getRepository('logistics_work_items')
      .update({ filter: { shipment_id: 100 }, values: { process_card_number: 7 } });
    await db.getRepository('shipments').create({ values: { id: 102, invoice_number: 'INV-99999999999' } });
    const choices = async (
      term: string,
      permissions: Record<string, Permission | null> = {},
      params: Record<string, unknown> = {},
    ) => {
      const ctx = context(
        {
          resourceName: 'shipments',
          workspaceCardSearch: term,
          fields: ['id'],
          paginate: true,
          page: 1,
          pageSize: 1,
          sort: ['id'],
          ...params,
        },
        permissions,
      );
      ctx.action.resourceName = 'shipments';
      await authorize(ctx, () => actions.list(ctx, async () => undefined));
      const { count, rows } = ctx.body as { count: number; rows: Model[] };
      return { count, ids: rows.map((row) => row.get('id')) };
    };
    expect(await choices('7')).toEqual({ count: 1, ids: [100] });
    expect(await choices('100')).toEqual({ count: 0, ids: [] });
    expect(await choices('7', {}, { filter: { id: 101 } })).toEqual({ count: 0, ids: [] });
    expect(await choices('AB123')).toEqual({ count: 2, ids: [100] });
    expect(await choices('AB123', {}, { page: 2 })).toEqual({ count: 2, ids: [101] });
    expect(await choices('99999999999')).toEqual({ count: 1, ids: [102] });
    expect(await choices('AB123', { transport_runs: { params: { filter: { run_number: 31 } } } })).toEqual({
      count: 0,
      ids: [],
    });
    for (const resource of ['shipments', 'logistics_work_items']) {
      expect(await choices('7', { [resource]: { params: { except: ['shipment_number'] } } })).toEqual({
        count: 0,
        ids: [],
      });
    }
    expect(await choices('7', { logistics_work_items: null })).toEqual({ count: 0, ids: [] });
    expect(await choices('INV', { logistics_work_items: null })).toEqual({ count: 1, ids: [102] });
    await expect(choices('7', { shipments: null })).rejects.toMatchObject({ status: 403 });
  });

  it('respects source row scopes and retains accessible runs without shipments', async () => {
    const rows = await list(
      context(
        {},
        {
          transport_runs: { params: { filter: { run_number: 30 } } },
          shipments: { params: { filter: { status: 'queue' } } },
        },
      ),
    );
    expect(rows.map((row) => row.id).sort()).toEqual(['10:0', '10:100']);
  });

  it('does not return hidden source fields or appended source records', async () => {
    const rows = await list(
      context(
        { appends: ['run', 'shipment'] },
        {
          transport_runs: { params: { fields: ['run_number', 'registration_number_input'] } },
          shipments: { params: { fields: ['shipment_number'] } },
        },
      ),
    );
    expect(rows[0]).toMatchObject({ run_number: 30 });
    expect(rows[0]).not.toHaveProperty('manager_comment');
    expect(rows[0]).not.toHaveProperty('run');
    expect(rows[0]).not.toHaveProperty('shipment');
    const selected = await list(context({ fields: ['run_number'] }));
    expect(Object.keys(selected[0]).sort()).toEqual(['id', 'run_number']);
  });

  it('добавляет к строке индикатора только доступные сроки, даже если пользователь скрыл колонки дат', async () => {
    const request = context(
      { workspaceGroupByRun: true, fields: ['shipment_number'] },
      { shipments: { params: { except: ['additional_check_response_deadline_60_days'] } } },
    );
    await authorize(request, () => groupedList(request, async () => undefined));
    const { rows } = request.body as { rows: Record<string, unknown>[] };
    const row = rows.find((item) => item.id === '10:100');
    expect(row).toMatchObject({ additional_check_response_deadline: '2026-12-10' });
    expect(row).not.toHaveProperty('additional_check_response_deadline_60_days');
    expect(row).not.toHaveProperty('manager_comment');
  });

  it('applies excluded source fields to grouped labels, row values, filters, sorting and search', async () => {
    const permissions = {
      transport_runs: { params: { except: ['registration_number_input'] } },
      shipments: { params: { fields: ['manager_comment', 'status'], except: ['manager_comment'] } },
    };
    const grouped = context(
      { workspaceGroupByRun: true, fields: ['registration_number', 'manager_comment', 'status'] },
      permissions,
    );
    await authorize(grouped, () => groupedList(grouped, async () => undefined));
    const page = grouped.body as { rows: Record<string, unknown>[]; workspace: { trips: { vehicles: object[] }[] } };
    expect(page.rows.some((row) => row.status === 'queue')).toBe(true);
    for (const row of page.rows) {
      expect(row).not.toHaveProperty('registration_number');
      expect(row).not.toHaveProperty('manager_comment');
    }
    const vehicles = page.workspace.trips.flatMap((trip) => trip.vehicles);
    expect(vehicles.length).toBeGreaterThan(0);
    for (const vehicle of vehicles) expect(vehicle).not.toHaveProperty('registration_number');
    await expect(list(context({ filter: { manager_comment: 'Скрытая заметка' } }, permissions))).rejects.toMatchObject({
      status: 403,
    });
    await expect(list(context({ sort: '-registration_number' }, permissions))).rejects.toMatchObject({ status: 403 });
    await expect(
      find(context({ searchTerm: 'Скрытая', searchFields: ['manager_comment'] }, permissions)),
    ).rejects.toMatchObject({ status: 422 });
  });

  it('keeps allowed appends but excludes fields denied by the workspace itself', async () => {
    const ctx = context(
      { fields: ['manager_comment', 'registration_number'] },
      {
        transport_runs: { params: { fields: [], appends: ['registration_number_input'] } },
      },
    );
    ctx.permission = { can: { params: { except: ['manager_comment'] } } };
    expect(await list(ctx)).toContainEqual({ id: '10:100', registration_number: 'AB123' });
  });

  it('returns the same creation timestamp for a shipment in two runs and respects shipment field access', async () => {
    const params = { fields: ['shipment_created_at'] };
    const fields = ['shipment_number', 'createdAt'];
    const rows = await list(context(params, { shipments: { params: { fields } } }));
    expect(rows.filter((row) => String(row.id).endsWith(':100')).map((row) => row.shipment_created_at)).toEqual([
      new Date('2026-11-16T15:30:00Z'),
      new Date('2026-11-16T15:30:00Z'),
    ]);
    const permitted = await list(
      context({ fields: ['shipment_created_at'] }, { shipments: { params: { fields: ['shipment_number'] } } }),
    );
    expect(permitted.every((row) => !Object.prototype.hasOwnProperty.call(row, 'shipment_created_at'))).toBe(true);
  });

  it('only offers shipment edits allowed on both the workspace row and the source card', async () => {
    const ctx = context(
      { workspaceGroupByRun: true },
      {
        'logistics_work_items:update': { params: { filter: { run_id: 10 }, blacklist: ['status'] } },
        'shipments:update': {
          params: { filter: { status: 'queue' }, whitelist: ['status', 'entered_in_1c', 'sent_to_client'] },
        },
        'shipments:list': { params: { except: ['sent_to_client'] } },
      },
    );
    await authorize(ctx, () => groupedList(ctx, async () => undefined));
    expect(ctx.body).toMatchObject({
      workspace: { editableShipmentFields: ['entered_in_1c'], editableShipmentRows: ['10:100'] },
    });
  });

  it.each(['shipments:update', 'logistics_work_items:update'])('hides quick edit without %s', async (action) => {
    const ctx = context({ workspaceGroupByRun: true }, { [action]: null });
    await authorize(ctx, () => groupedList(ctx, async () => undefined));
    expect(ctx.body).toMatchObject({ workspace: { editableShipmentFields: [] } });
  });

  async function edit(params: Record<string, unknown>, permissions?: Record<string, Permission | null>) {
    const ctx = context(params, permissions);
    ctx.state.currentUser = { id: 1 };
    ctx.method = 'POST';
    ctx.action.actionName = 'update';
    ctx.permission = { can: permissions?.['logistics_work_items:update'] ?? {} };
    await authorize(ctx, () => update(ctx, async () => undefined));
  }

  it('saves a quick-edited shipment checkbox on the underlying shipment and a run value on the underlying run', async () => {
    const afterUpdate = vi.fn();
    db.on('shipments.afterUpdateWithAssociations', afterUpdate);
    await edit({ filterByTk: '10:100', values: { ntm_export_declaration_required: true } });
    expect((await db.getRepository('shipments').findById(100))?.get('ntm_export_declaration_required')).toBe(true);
    expect((await db.getRepository('shipments').findById(101))?.get('ntm_export_declaration_required')).toBe(false);
    expect(
      (await db.getRepository('logistics_work_items').findById('10:100'))?.get('ntm_export_declaration_required'),
    ).not.toBe(true);
    expect(afterUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ id: 100 }),
      expect.objectContaining({
        context: expect.objectContaining({ state: { currentUser: { id: 1 } } }),
        transaction: expect.anything(),
      }),
    );

    await edit({ filterByTk: '10:0', values: { transport_type: 'sea' } });
    expect((await db.getRepository('transport_runs').findById(10))?.get('transport_type')).toBe('sea');
  });

  it('rejects a stale workspace row after its shared shipment has been detached', async () => {
    await db.getRepository('transport_run_shipments').destroy({ filter: { transport_run_id: 10, shipment_id: 100 } });
    const values = { ntm_export_declaration_required: true };
    await expect(edit({ filterByTk: '10:100', values })).rejects.toMatchObject({ status: 404 });
    const shipments = db.getRepository('shipments');
    expect((await shipments.findById(100))?.get('ntm_export_declaration_required')).toBe(false);
    await edit({ filterByTk: '11:100', values });
    expect((await shipments.findById(100))?.get('ntm_export_declaration_required')).toBe(true);
  });

  it('requires permission on the visible row, source record and field', async () => {
    const params = { filterByTk: '10:100', values: { ntm_export_declaration_required: true } };
    await expect(edit(params, { 'shipments:update': null })).rejects.toMatchObject({ status: 403 });
    await expect(edit(params, { 'shipments:update': { params: { whitelist: ['status'] } } })).rejects.toMatchObject({
      status: 403,
    });
    await expect(
      edit(params, { 'shipments:update': { params: { filter: { status: 'released' } } } }),
    ).rejects.toMatchObject({ status: 403 });
    await expect(edit(params, { 'shipments:list': { params: { fields: ['status'] } } })).rejects.toMatchObject({
      status: 403,
    });
    await expect(
      edit(params, { 'transport_runs:list': { params: { filter: { run_number: 31 } } } }),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      edit(params, { 'logistics_work_items:update': { params: { blacklist: ['ntm_export_declaration_required'] } } }),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      edit(params, { 'logistics_work_items:update': { params: { filter: { id: '11:100' } } } }),
    ).rejects.toMatchObject({ status: 404 });
    expect((await db.getRepository('shipments').findById(100))?.get('ntm_export_declaration_required')).toBe(false);
  });

  it('saves enabled business values with native types and accepts explicit clears', async () => {
    const samples = {
      status: 'warehouse',
      invoice_number: 'INV-42',
      invoice_value: '1\u202f234,50',
      customs_scheme: 'els',
      customs_warehouse_storage_date: '2028-02-29',
      declaration_number: 'DT-12',
      application_number: 'ZV-42',
      documents_in_badis: false,
      customs_payments_amount: '24,5',
      eco_fee: 0,
      ktc_amount: 500,
      ntm_certificate_goods: '1, 2',
      ntm_skk_goods: '3',
      ntm_kfk_goods: '4',
      ntm_honest_sign_goods: '5',
      ntm_export_declaration_required: true,
      ntm_honest_sign_sum: 7.25,
      goods_count: '2',
      entered_in_1c: true,
      sent_to_client: true,
      additional_check_response_deadline: '2026-12-10',
      additional_check_response_deadline_60_days: '2027-01-29',
      actual_control: true,
      anosov_distributed: true,
      manager_comment: 'Уточнение',
    };
    for (const [field, value] of Object.entries(samples)) {
      await edit({ filterByTk: '10:100', values: { [field]: value } });
    }
    const shipment = await db.getRepository('shipments').findById(100);
    expect(shipment?.toJSON()).toMatchObject({
      ...samples,
      invoice_value: 1234.5,
      customs_payments_amount: 24.5,
      goods_count: 2,
    });
    for (const field of ['customs_warehouse_storage_date', 'customs_scheme', 'invoice_value']) {
      await edit({ filterByTk: '10:100', values: { [field]: null } });
      expect((await db.getRepository('shipments').findById(100))?.get(field)).toBeNull();
    }
    await edit({ filterByTk: '10:100', values: { registration_number: 'AB123' } });
    expect((await db.getRepository('transport_runs').findById(10))?.get('registration_number_input')).toBe('AB123');
  });

  it('rejects impossible dates, invalid select values and clearing required fields', async () => {
    for (const values of [
      { customs_warehouse_storage_date: '2026-02-29' },
      { additional_check_response_deadline: '30.11.2026' },
      { customs_scheme: 'unknown' },
      { status: null },
      { transport_type: null },
      { registration_number: ' ' },
    ]) {
      await expect(edit({ filterByTk: '10:100', values })).rejects.toMatchObject({ status: 400 });
    }
  });

  it('rejects missing or mismatched rows and invalid cell values', async () => {
    await expect(edit({ filterByTk: '11:101', values: { status: 'queue' } })).rejects.toMatchObject({ status: 404 });
    await expect(edit({ filterByTk: '10:0', values: { status: 'queue' } })).rejects.toMatchObject({ status: 422 });
    await expect(edit({ filterByTk: '10:100', values: { shipment_number: 200 } })).rejects.toMatchObject({
      status: 422,
    });
    await expect(edit({ filterByTk: '10:100', values: { company_name: 'Компания' } })).rejects.toMatchObject({
      status: 422,
    });
    await expect(
      edit({ filterByTk: '10:100', values: { ntm_export_declaration_required: 'false' } }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      edit({ filterByTk: '10:100', values: { status: 'queue', ntm_export_declaration_required: true } }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('denies access without source permissions and still prohibits deleting a work-list row', async () => {
    await expect(list(context({}, { shipments: null }))).rejects.toMatchObject({ status: 403 });
    const ctx = context();
    ctx.action.actionName = 'destroy';
    await expect(authorize(ctx, async () => undefined)).rejects.toMatchObject({ status: 403 });
  });

  it('searches current values while preserving filters and sees subsequent updates', async () => {
    expect((await find(context({ searchTerm: 'AB123', filter: { run_number: 30 } }))).map((row) => row.id)).toEqual([
      '10:100',
      '10:101',
    ]);
    await db
      .getRepository('logistics_work_items')
      .update({ filterByTk: '10:100', values: { registration_number: 'NEW999' } });
    expect((await find(context({ searchTerm: 'NEW999' }))).map((row) => row.id)).toEqual(['10:100']);
    expect((await find(context({ searchTerm: 'AB123' }))).map((row) => row.id)).toEqual(['10:101']);
    expect(
      (await find(context({ searchTerm: '100', searchFields: ['shipment_number'] }))).map((row) => row.id),
    ).toEqual(['10:100']);
    expect(
      (await find(context({ searchTerm: '№100', searchFields: ['shipment_number'] }))).map((row) => row.id),
    ).toEqual(['10:100']);
  });

  it('does not search, filter or sort by inaccessible fields', async () => {
    const permissions = { shipments: { params: { fields: ['shipment_number'] } } };
    await expect(
      find(context({ searchTerm: 'Скрытая', searchFields: ['manager_comment'] }, permissions)),
    ).rejects.toMatchObject({ status: 422 });
    await expect(
      list(context({ filter: { manager_comment: { $includes: 'Скрытая' } } }, permissions)),
    ).rejects.toMatchObject({ status: 403 });
    await expect(list(context({ sort: ['manager_comment'] }, permissions))).rejects.toMatchObject({ status: 403 });
    await expect(list(context({ sort: '-manager_comment' }, permissions))).rejects.toMatchObject({ status: 403 });
  });

  it('searches Russian status labels and respects the selected search fields', async () => {
    expect(
      (await find(context({ searchTerm: 'очеред', searchFields: ['status'] }))).map((row) => row.id).sort(),
    ).toEqual(['10:100', '11:100']);
    expect((await find(context({ searchTerm: 'Выпуск', searchFields: ['status'] }))).map((row) => row.id)).toEqual([
      '10:101',
    ]);
    expect(await find(context({ searchTerm: 'Выпуск', searchFields: ['registration_number'] }))).toEqual([]);
    await expect(
      find(
        context(
          { searchTerm: 'Выпуск', searchFields: ['status'] },
          { shipments: { params: { fields: ['shipment_number'] } } },
        ),
      ),
    ).rejects.toMatchObject({ status: 422 });
  });

  it('searches Russian transport labels and respects field permissions', async () => {
    expect(
      (await find(context({ searchTerm: 'Автомобиль', searchFields: ['transport_type'] }))).map((row) => row.id),
    ).toEqual(['10:100']);
    expect(
      (await find(context({ searchTerm: 'Морская', searchFields: ['transport_type'] }))).map((row) => row.id),
    ).toEqual(['11:100']);
    await expect(
      find(
        context(
          { searchTerm: 'Морская', searchFields: ['transport_type'] },
          { transport_runs: { params: { fields: ['run_number'] } } },
        ),
      ),
    ).rejects.toMatchObject({ status: 422 });
  });

  it('validates search and filter input and returns an empty result for a missing value', async () => {
    for (const searchTerm of ['', 'ab', 'x'.repeat(101), 123]) {
      await expect(find(context({ searchTerm }))).rejects.toMatchObject({ status: 400 });
    }
    await expect(find(context({ searchTerm: 'ABC', searchFields: '[invalid' }))).rejects.toMatchObject({ status: 400 });
    await expect(list(context({ filter: '[invalid' }))).rejects.toMatchObject({ status: 400 });
    expect(await find(context({ searchTerm: "';DROP TABLE shipments;--" }))).toEqual([]);
    expect(await db.getRepository('shipments').count()).toBe(2);
  });

  it('paginates by whole trips before fetching fields and orders vehicles by creation time', async () => {
    const queries = vi.spyOn(db.sequelize, 'query');
    const ctx = context({ workspaceGroupByRun: true, pageSize: 1, page: 1, sort: ['-run_number'] });
    await authorize(ctx, () => groupedList(ctx, async () => undefined));
    expect(ctx.body).toMatchObject({
      count: 1,
      page: 1,
      pageSize: 1,
      totalPage: 1,
      workspace: {
        shipmentCount: 2,
        vehicleCount: 2,
        tripCount: 1,
        runTotals: { '10': 2, '11': 1 },
        trips: [{ runIds: ['10', '11'], shipmentCount: 2 }],
      },
    });
    const result = ctx.body as {
      rows: { id: string }[];
      workspace: { shipmentRuns: Record<string, { id: string }[]> };
    };
    expect(result.rows.map((row) => row.id).sort()).toEqual(['10:0', '10:100', '10:101', '11:100']);
    expect(result.rows.at(-1)?.id).toBe('11:100');
    expect(result.workspace.shipmentRuns['100'].map((run) => run.id).sort()).toEqual(['10', '11']);
    const grouped = queries.mock.calls
      .map(([sql]) => (typeof sql === 'string' ? sql : ''))
      .filter((sql) => /GROUP BY/i.test(sql));
    expect(grouped.length).toBeGreaterThan(0);
    for (const sql of grouped) expect(sql).not.toMatch(/ORDER BY[^;]*["`]id["`]/i);
    queries.mockRestore();
  });

  it('отбирает процессы по поиску до разбивки на страницы без дополнительных фильтров', async () => {
    await db.getRepository('logistics_work_items').create({
      values: {
        id: '12:0',
        run_id: 12,
        run_created_at: new Date('2026-11-20T02:00:00Z'),
        registration_number: 'NEW123',
      },
    });
    for (const [searchTerm, count] of [
      ['CD456', 1],
      ['UNKNOWN', 0],
    ] as const) {
      const ctx = context({
        workspaceGroupByRun: true,
        pageSize: 1,
        searchTerm,
        searchFields: ['registration_number'],
      });
      ctx.action.actionName = 'searchCurrentCollection';
      await authorize(ctx, () => search(ctx, async () => undefined));
      expect(ctx.body).toMatchObject({
        count,
        totalPage: count,
        workspace: { vehicleCount: count, shipmentCount: count },
      });
      expect((ctx.body as { rows: { id: string }[] }).rows.map((row) => row.id)).toEqual(count ? ['11:100'] : []);
    }
  });

  it('фильтрует и сортирует по номеру в процессе, сохраняя исходное ограничение роли', async () => {
    const filter = { shipment_number: { $eq: 2 } };
    const scope = { shipment_number: 100 };
    const ctx = context({ workspaceGroupByRun: true, filter: { $and: [scope, filter] } });
    ctx.permission = { can: { params: { filter: scope } }, rawParams: { filter } };
    await authorize(ctx, () => groupedList(ctx, async () => undefined));
    expect(ctx.body).toMatchObject({ rows: [{ id: '10:100' }], workspace: { shipmentCount: 1, vehicleCount: 1 } });

    for (const [field, ids] of [
      ['shipment_number', ['10:101', '10:100']],
      ['-shipment_number', ['10:100', '10:101']],
    ] as const) {
      const sorted = context({ workspaceGroupByRun: true, sort: [field], filter: { registration_number: 'AB123' } });
      await authorize(sorted, () => groupedList(sorted, async () => undefined));
      expect((sorted.body as { rows: { id: string }[] }).rows.map((row) => row.id)).toEqual(ids);
    }
  });

  it('ищет по локальному номеру карточки и не открывает скрытое поле в обход прав', async () => {
    const ctx = context({ workspaceGroupByRun: true, searchTerm: '№ 2', searchFields: ['shipment_number'] });
    ctx.action.actionName = 'searchCurrentCollection';
    await authorize(ctx, () => search(ctx, async () => undefined));
    expect(ctx.body).toMatchObject({ rows: [{ id: '10:100' }, { id: '11:100' }] });
    for (const field of ['shipment_number', 'process_card_number']) {
      const restricted = context(
        { workspaceGroupByRun: true, filter: { [field]: 2 } },
        {
          shipments: { params: { fields: ['status'] } },
        },
      );
      await expect(authorize(restricted, () => groupedList(restricted, async () => undefined))).rejects.toMatchObject({
        status: 403,
      });
    }
  });

  it('supports both latest filters and rejects invalid workspace options', async () => {
    for (const [workspaceTripFilter, size] of [
      ['latest', 3],
      ['latestTrip', 4],
      ['multi', 4],
      ['single', 0],
    ] as const) {
      const ctx = context({ workspaceGroupByRun: true, workspaceTripFilter });
      await authorize(ctx, () => groupedList(ctx, async () => undefined));
      expect((ctx.body as { rows: unknown[] }).rows).toHaveLength(size);
    }
    for (const extra of [{ workspaceTripFilter: 'bad' }, { workspaceTripOrder: 'bad' }]) {
      const ctx = context({ workspaceGroupByRun: true, ...extra });
      await expect(authorize(ctx, () => groupedList(ctx, async () => undefined))).rejects.toMatchObject({
        status: 400,
      });
    }
  });

  it('keeps source scopes and field restrictions in grouped rows and link badges', async () => {
    const ctx = context(
      { workspaceGroupByRun: true, pageSize: 1, filter: { status: 'queue' } },
      {
        transport_runs: { params: { fields: ['run_number'], filter: { run_number: 30 } } },
        shipments: { params: { fields: ['shipment_number', 'status'] } },
      },
    );
    await authorize(ctx, () => groupedList(ctx, async () => undefined));
    expect(ctx.body).toMatchObject({ count: 1, workspace: { shipmentCount: 1, runTotals: { '10': 2 } } });
    const result = ctx.body as { rows: object[]; workspace: { shipmentRuns: Record<string, object[]> } };
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).not.toHaveProperty('registration_number');
    expect(result.rows[0]).not.toHaveProperty('run_created_at');
    expect(ctx.body).toMatchObject({ workspace: { tripCount: 1, vehicleCount: 1, trips: [{ runIds: ['10'] }] } });
    expect(result.workspace.shipmentRuns['100']).toEqual([{ id: '10', run_number: 30 }]);
  });

  it('validates group pagination and returns an empty page for an unmatched filter', async () => {
    for (const params of [{ page: 0 }, { page: 1.5 }, { pageSize: 201 }, { pageSize: 'invalid' }]) {
      const ctx = context({ workspaceGroupByRun: true, ...params });
      await expect(authorize(ctx, () => groupedList(ctx, async () => undefined))).rejects.toMatchObject({
        status: 400,
      });
    }
    const ctx = context({ workspaceGroupByRun: true, filter: { run_number: 999 } });
    await authorize(ctx, () => groupedList(ctx, async () => undefined));
    expect(ctx.body).toMatchObject({ count: 0, rows: [], workspace: { shipmentCount: 0 } });
  });

  it('includes links for shipments omitted by the current filter so the run overview remains complete', async () => {
    const ctx = context({ workspaceGroupByRun: true, filter: { status: 'release' } });
    await authorize(ctx, () => groupedList(ctx, async () => undefined));
    expect(ctx.body).toMatchObject({ count: 1, workspace: { shipmentCount: 1, runTotals: { '10': 2 } } });
    const result = ctx.body as { workspace: { shipmentRuns: Record<string, { id: string }[]> } };
    expect(result.workspace.shipmentRuns['100'].map((run) => run.id).sort()).toEqual(['10', '11']);
  });
});
