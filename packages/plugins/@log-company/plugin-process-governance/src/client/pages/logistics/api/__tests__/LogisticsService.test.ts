/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { APIClient } from '@nocobase/client';
import { describe, expect, it, vi } from 'vitest';
import { LogisticsService } from '../LogisticsService';

type Row = Record<string, unknown>;
type ResourceResponse<T> = Promise<{ data: { data: T } }>;

function createResourceStub() {
  return {
    get: vi.fn(async (_options: Row): ResourceResponse<Row> => ({ data: { data: {} } })),
    list: vi.fn(async (_options: Row): ResourceResponse<Row[]> => ({ data: { data: [] } })),
    create: vi.fn(async (_options: { values: Row }): ResourceResponse<Row> => ({ data: { data: {} } })),
    update: vi.fn(async (_options: { filterByTk: string; values: Row }) => undefined),
    destroy: vi.fn(async (_options: { filterByTk: string }) => undefined),
    add: vi.fn(async (_options: { values: string[] }) => undefined),
    remove: vi.fn(async (_options: { values: string[] }) => undefined),
  };
}

function setup() {
  const resources = new Map<string, ReturnType<typeof createResourceStub>>();
  const api = {
    resource(name: string, sourceId?: string) {
      const key = sourceId ? `${name}:${sourceId}` : name;
      const existing = resources.get(key);
      if (existing) {
        return existing;
      }
      const resource = createResourceStub();
      resources.set(key, resource);
      return resource;
    },
  };
  return { service: new LogisticsService(Object.assign(new APIClient(), api)), resources, api };
}

describe('LogisticsService', () => {
  it('loads a selected run and shipment using the real source identifier', async () => {
    const { service, api } = setup();
    const runs = api.resource('transport_runs');
    const shipments = api.resource('shipments');
    runs.get.mockResolvedValue({ data: { data: { id: '101', run_number: 30 } } });
    shipments.get.mockResolvedValue({ data: { data: { id: '202', shipment_number: 16, status: 'queue' } } });
    await expect(service.getRun('101')).resolves.toMatchObject({ id: '101', runNumber: 30 });
    await expect(service.getShipment('202')).resolves.toMatchObject({ id: '202', shipmentNumber: 16 });
    expect(runs.get).toHaveBeenCalledWith(expect.objectContaining({ filterByTk: '101' }));
    expect(shipments.get).toHaveBeenCalledWith(expect.objectContaining({ filterByTk: '202' }));
  });

  it('does not open an empty form for a missing source record and propagates API errors', async () => {
    const { service, api } = setup();
    await expect(service.getRun('101')).rejects.toThrow('ТС не найдено');
    await expect(service.getShipment('202')).rejects.toThrow('Поставка не найдена');
    const shipments = api.resource('shipments');
    shipments.get.mockRejectedValue(new Error('API unavailable'));
    await expect(service.getShipment('202')).rejects.toThrow('API unavailable');
  });
  it('loads the projected machine number without exposing the vehicle association as a form field', async () => {
    const { service, api } = setup();
    const runs = api.resource('transport_runs');
    runs.list.mockResolvedValue({
      data: {
        data: [
          {
            id: '101',
            run_number: 7,
            registration_number_input: 'AB123CD',
          },
        ],
      },
    });

    await expect(service.getRuns()).resolves.toMatchObject([
      {
        id: '101',
        runNumber: 7,
        registrationNumber: 'AB123CD',
      },
    ]);
    expect(runs.list).toHaveBeenCalledWith(
      expect.objectContaining({
        fields: expect.arrayContaining(['registration_number_input']),
      }),
    );
  });

  it('maps a run form to the normalized NocoBase associations', async () => {
    const { service, resources, api } = setup();
    const runs = api.resource('transport_runs');
    runs.create.mockResolvedValue({ data: { data: { id: '101', run_number: 7 } } });

    await service.createRun({
      registrationNumber: 'AB123CD',
      departureCityId: '20',
      managerId: '1',
      declarantId: null,
      managerIds: ['2', '3'],
      declarantIds: [],
      parentRunIds: ['99'],
    });

    expect(resources.get('transport_runs')?.create).toHaveBeenCalledWith({
      values: {
        registration_number_input: 'AB123CD',
        departure_city: { id: '20' },
        manager: { id: '1' },
        declarant: null,
        managers: [{ id: '2' }, { id: '3' }],
        declarants: [],
        parent_runs: [{ id: '99' }],
      },
    });
  });

  it('normalizes a shipment returned through the run association', async () => {
    const { service, api } = setup();
    const shipments = api.resource('transport_runs.shipments', 'run-1');
    shipments.list.mockResolvedValue({
      data: {
        data: [
          {
            id: 'shipment-1',
            shipment_number: 12,
            status: 'in_work',
            chinese_client: { id: 'client-1', name: 'Клиент' },
            company: { id: 'company-1', name: 'Компания' },
            route_delivery_number: 'DEL-10',
            documents_in_badis: true,
          },
        ],
      },
    });

    await expect(service.getRunShipments('run-1')).resolves.toMatchObject([
      {
        id: 'shipment-1',
        shipmentNumber: 12,
        status: 'in_work',
        chineseClient: { id: 'client-1', label: 'Клиент' },
        company: { id: 'company-1', label: 'Компания' },
        documentsInBadis: true,
      },
    ]);
  });

  it('saves and reads every selected Chinese client', async () => {
    const { service, api } = setup();
    const resource = api.resource('shipments');
    resource.create.mockResolvedValue({
      data: {
        data: {
          id: 'shipment-1',
          chinese_client: [
            { id: 'a', name: 'Клиент А' },
            { id: 'b', name: 'Клиент Б' },
          ],
        },
      },
    });
    const shipment = await service.createShipment({ chineseClientIds: ['a', 'b'], companyId: 'company-1' });
    expect(resource.create.mock.calls[0][0].values.chinese_client).toEqual(['a', 'b']);
    expect(shipment.chineseClients).toEqual([
      { id: 'a', label: 'Клиент А' },
      { id: 'b', label: 'Клиент Б' },
    ]);
  });

  it('does not send removed fields from an outdated client value object', async () => {
    const { service, api } = setup();
    const shipments = api.resource('shipments');
    const outdatedValues = {
      chineseClientId: 'client-1',
      companyId: 'company-1',
      status: 'queue',
      routeDeliveryNumber: '',
      declarationReleaseDate: null,
      applicationReleaseDate: null,
      invoiceNumber: 'INV-1',
    };
    await service.updateShipment('shipment-1', outdatedValues);
    const values = shipments.update.mock.calls[0][0].values;
    expect(values.invoice_number).toBe('INV-1');
    for (const field of ['route_delivery_number', 'declaration_release_date', 'application_release_date']) {
      expect(values).not.toHaveProperty(field);
    }
  });

  it('uses add and remove without deleting the shipment', async () => {
    const { service, api } = setup();
    const relation = api.resource('transport_runs.shipments', 'run-1');

    await service.attachShipments('run-1', ['shipment-1']);
    await service.detachShipment('run-1', 'shipment-1');

    expect(relation.add).toHaveBeenCalledWith({ values: ['shipment-1'] });
    expect(relation.remove).toHaveBeenCalledWith({ values: ['shipment-1'] });
    expect(relation.destroy).not.toHaveBeenCalled();
  });

  it('loads stable history field names for localized rendering', async () => {
    const { service, api } = setup();
    const history = api.resource('transport_run_history');
    history.list.mockResolvedValue({
      data: {
        data: [
          {
            id: 'history-1',
            event_type: 'field_changed',
            field_name: 'departure_city',
            field_label: 'Город отправления',
            old_value: 'Хуньчунь',
            new_value: 'Суйфэньхэ',
            createdAt: '2026-09-15T00:00:00.000Z',
            createdBy: { nickname: 'Менеджер' },
          },
        ],
      },
    });

    await expect(service.getRunHistory('run-1')).resolves.toMatchObject([
      {
        id: 'history-1',
        eventType: 'field_changed',
        fieldName: 'departure_city',
        oldValue: 'Хуньчунь',
        newValue: 'Суйфэньхэ',
        createdBy: 'Менеджер',
      },
    ]);
    expect(history.list).toHaveBeenCalledWith(
      expect.objectContaining({
        filter: { transport_run_id: 'run-1' },
        fields: expect.arrayContaining(['field_name']),
      }),
    );
  });

  it('requests reference data using only columns present in each collection', async () => {
    const { service, resources } = setup();

    await service.getReferenceData();

    for (const resource of ['chinese_clients', 'our_companies', 'customs_warehouses', 'departure_cities']) {
      expect(resources.get(resource)?.list).toHaveBeenCalledWith(
        expect.objectContaining({ sort: ['name', 'id'], fields: ['id', 'name'] }),
      );
    }
    expect(resources.get('contracts')?.list).toHaveBeenCalledWith(
      expect.objectContaining({
        sort: ['name', 'id'],
        fields: ['id', 'name'],
        appends: ['importers'],
      }),
    );
    expect(resources.get('users')?.list).toHaveBeenCalledWith(
      expect.objectContaining({ sort: ['nickname', 'id'], fields: ['id', 'nickname', 'username'] }),
    );
    for (const titles of [['Менеджер', 'Декларант'], ['Декларант']]) {
      expect(resources.get('users')?.list).toHaveBeenCalledWith(
        expect.objectContaining({ filter: { 'roles.title': { $in: titles } } }),
      );
    }
  });

  it('loads the companies linked to each contract', async () => {
    const { service, api } = setup();
    const contracts = api.resource('contracts');
    contracts.list.mockResolvedValue({
      data: {
        data: [
          {
            id: 'contract-1',
            name: 'N-SFT-0726',
            importers: [{ id: 'company-1' }, { id: 'company-2' }],
          },
        ],
      },
    });

    await expect(service.getReferenceData()).resolves.toMatchObject({
      contracts: [
        {
          id: 'contract-1',
          label: 'N-SFT-0726',
          companyIds: ['company-1', 'company-2'],
        },
      ],
    });
  });
});
