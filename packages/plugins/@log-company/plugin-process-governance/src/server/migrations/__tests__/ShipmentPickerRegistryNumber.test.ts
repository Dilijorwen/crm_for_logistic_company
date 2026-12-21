/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { expect, it } from 'vitest';
import { workspaceUnifiedShipmentPicker } from '../../infrastructure/metadata/WorkspaceAssociatedShipmentsTree';
import { workspaceColumn } from '../../infrastructure/metadata/LogisticsWorkspaceNativeModels';
import { pickerColumnPatch } from '../20261218040000-shipment-picker-registry-number';

it('в выборе существующей ДТ подписывает сквозной номер как номер в реестре', () => {
  const picker = workspaceUnifiedShipmentPicker('lcwsrunformunifiedshipmentfield');
  const tables = picker.subModels?.items;
  if (!Array.isArray(tables)) throw new Error('Missing picker tables');
  const columns = tables[0].subModels?.columns;
  if (!Array.isArray(columns)) throw new Error('Missing picker columns');
  const [number] = columns;
  expect(number.props?.title).toBe('№ в реестре');
  expect(number.stepParams).toMatchObject({
    fieldSettings: { init: { fieldPath: 'shipment_number' } },
    tableColumnSettings: { title: { title: '№ в реестре' } },
  });
});

it('обновляет подпись один раз, сохраняет ширину и пропускает пользовательские названия', () => {
  const column = workspaceColumn('lcwsrsassocol0', 'shipments', 'shipment_number');
  column.props = { title: 'Карточка ДТ', width: 191 };
  const patch = pickerColumnPatch(column);
  expect(patch?.props).toEqual({ title: '№ в реестре', width: 191 });
  expect(pickerColumnPatch({ ...column, ...patch })).toBeUndefined();
  expect(pickerColumnPatch({ ...column, props: { title: 'Мой номер' } })).toBeUndefined();
  expect(pickerColumnPatch(workspaceColumn('lcwsrsassocol0', 'shipments', 'invoice_number'))).toBeUndefined();
});
