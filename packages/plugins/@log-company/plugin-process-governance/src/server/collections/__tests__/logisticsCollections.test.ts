/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { describe, expect, it } from 'vitest';
import { logisticsReverseShipmentAssociationFields } from '../../infrastructure/metadata/LogisticsAssociationFields';
import { logisticsSystemFields } from '../../infrastructure/metadata/LogisticsSystemFields';
import shipmentComments from '../shipmentComments';
import shipmentHistory from '../shipmentHistory';
import shipments from '../shipments';
import logisticsWorkItems from '../logisticsWorkItems';
import transportRunHistory from '../transportRunHistory';
import transportRuns from '../transportRuns';
import vehicles from '../vehicles';

const primaryCollections = [transportRuns, shipments, logisticsWorkItems, transportRunHistory, shipmentHistory];
const supportCollections = [vehicles, shipmentComments];

function collectInterfaceText(value: unknown): string[] {
  if (typeof value === 'string') {
    return [value];
  }
  if (Array.isArray(value)) {
    return value.flatMap(collectInterfaceText);
  }
  if (value === null || typeof value !== 'object') {
    return [];
  }
  return Object.values(value as Record<string, unknown>).flatMap(collectInterfaceText);
}

describe('logistics collection metadata', () => {
  it('keeps operational collections visible in the NocoBase designer', () => {
    expect(primaryCollections.map((collection) => [collection.name, collection.title, collection.hidden])).toEqual([
      ['transport_runs', 'Транспортные средства', false],
      ['shipments', 'Карточки ДТ', false],
      ['logistics_work_items', 'Общий рабочий список', false],
      ['transport_run_history', 'История ТС', false],
      ['shipment_history', 'История карточек ДТ', false],
    ]);
  });

  it('uses a read-only view for the common workspace without duplicating operational data', () => {
    expect(logisticsWorkItems).toMatchObject({
      name: 'logistics_work_items',
      view: true,
      writableView: false,
      titleField: 'shipment_number',
    });
    expect(logisticsWorkItems.fields?.map((field) => field.name)).toEqual(
      expect.arrayContaining([
        'run_number',
        'registration_number',
        'manager_names',
        'shipment_number',
        'status',
        'declaration_number',
      ]),
    );
  });

  it('hides support collections from the designer', () => {
    expect(supportCollections.map((collection) => [collection.name, collection.hidden])).toEqual([
      ['vehicles', true],
      ['shipment_comments', true],
    ]);
  });

  it('uses direct Russian labels without i18n expressions', () => {
    const interfaceText = [...primaryCollections, ...supportCollections].flatMap(collectInterfaceText);
    expect(interfaceText.some((value) => value.includes('{{t('))).toBe(false);
    expect(interfaceText).toContain('Номер ТС');
    expect(interfaceText).toContain('Карточка ДТ');
    expect(interfaceText).toContain('Начальное значение');
    expect(interfaceText).toContain('Добавлено исходное ТС');
    expect(interfaceText).toContain('Добавлено ТС реэкспорта');
  });

  it('uses the shipment number as title and hides the technical vehicle relation', () => {
    expect(shipments.titleField).toBe('shipment_number');
    expect(shipments.fields?.some((field) => field.name === 'display_name')).toBe(false);
    expect(transportRuns.fields?.find((field) => field.name === 'vehicle')?.hidden).toBe(true);
    expect(transportRuns.fields?.find((field) => field.name === 'vehicle_id')?.hidden).toBe(true);
  });

  it('stores the optional-selection status on shipments instead of runs', () => {
    const status = shipments.fields?.find((field) => field.name === 'status');

    expect(status).toMatchObject({ allowNull: false, defaultValue: 'queue' });
    expect(status?.validation).toBeUndefined();
    expect(status?.uiSchema?.required).toBeUndefined();
    expect(transportRuns.fields?.some((field) => field.name === 'status')).toBe(false);
  });

  it('accepts a comma or a dot in every double shipment field', () => {
    const doubleFields = shipments.fields?.filter((field) => field.type === 'double') ?? [];
    expect(doubleFields).toHaveLength(6);
    for (const field of doubleFields) {
      expect(field.uiSchema?.['x-component-props']).toEqual(expect.objectContaining({ decimalSeparator: ',' }));
    }
  });

  it('exposes reverse shipment relations for companies and Chinese clients', () => {
    expect(logisticsReverseShipmentAssociationFields).toEqual([
      expect.objectContaining({
        collectionName: 'chinese_clients',
        field: expect.objectContaining({
          name: 'shipments',
          type: 'belongsToMany',
          target: 'shipments',
          foreignKey: 'chinese_client_id',
          otherKey: 'shipment_id',
          through: 'shipment_chinese_clients',
        }),
      }),
      expect.objectContaining({
        collectionName: 'our_companies',
        field: expect.objectContaining({
          name: 'shipments',
          type: 'hasMany',
          target: 'shipments',
          foreignKey: 'company_id',
        }),
      }),
    ]);
  });

  it('registers Russian timestamp fields for mutable and append-only logistics collections', () => {
    expect(logisticsSystemFields).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          collectionName: 'transport_runs',
          field: expect.objectContaining({ name: 'createdAt', interface: 'createdAt' }),
        }),
        expect.objectContaining({
          collectionName: 'transport_runs',
          field: expect.objectContaining({ name: 'updatedAt', interface: 'updatedAt' }),
        }),
        expect.objectContaining({
          collectionName: 'shipment_history',
          field: expect.objectContaining({ name: 'createdAt', interface: 'createdAt' }),
        }),
      ]),
    );
    expect(
      logisticsSystemFields.some(
        (definition) => definition.collectionName === 'shipment_history' && definition.field.name === 'updatedAt',
      ),
    ).toBe(false);
    expect(collectInterfaceText(logisticsSystemFields).some((value) => value.includes('{{t('))).toBe(false);
  });
});
