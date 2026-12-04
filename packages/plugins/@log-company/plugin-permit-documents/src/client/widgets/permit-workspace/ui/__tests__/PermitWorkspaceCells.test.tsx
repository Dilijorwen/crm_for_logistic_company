/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React from 'react';
import '@testing-library/jest-dom/vitest';
import { render, screen, waitFor } from '@testing-library/react';
import {
  aclCheck,
  dateTimeFormat,
  displayFieldComponent,
  DisplayDateTimeFieldModel,
  DisplayEnumFieldModel,
  DisplayNumberFieldModel,
  fixed,
  numberFormat,
  overflowMode,
  TableBlockModel,
  TableColumnModel,
  titleField,
} from '@nocobase/client';
import { DataSourceManager, FlowEngine, FlowEngineProvider, type ModelConstructor } from '@nocobase/flow-engine';
import { expect, it, vi } from 'vitest';

const dateField = { type: 'dateOnly', interface: 'date' };
const dateProps = { dateOnly: true, dateFormat: 'DD.MM.YYYY' };
const permitFields = [
  {
    name: 'category',
    type: 'string',
    interface: 'select',
    uiSchema: {
      title: 'Категория',
      enum: [
        { value: 'ordinary', label: 'Обычный' },
        { value: 'rented', label: 'Арендованный' },
        { value: 'voluntary', label: 'Добровольный' },
      ],
    },
    model: 'DisplayEnumFieldModel',
  },
  {
    ...dateField,
    name: 'period_from',
    uiSchema: { title: 'Срок с', 'x-component-props': dateProps },
    model: 'DisplayDateTimeFieldModel',
  },
  {
    ...dateField,
    name: 'period_until',
    uiSchema: { title: 'Срок до', 'x-component-props': dateProps },
    model: 'DisplayDateTimeFieldModel',
  },
];
const regulationFields = [
  {
    name: 'fsa_id',
    type: 'integer',
    interface: 'integer',
    uiSchema: { title: 'ID ФСА', 'x-component-props': { separator: '0.00', step: '1' } },
    model: 'DisplayNumberFieldModel',
  },
];

async function renderCells(collectionName: string, fields: typeof permitFields | typeof regulationFields, row: object) {
  const engine = new FlowEngine();
  engine.registerModels({
    TableBlockModel: TableBlockModel as unknown as ModelConstructor,
    TableColumnModel: TableColumnModel as unknown as ModelConstructor,
    DisplayDateTimeFieldModel,
    DisplayEnumFieldModel,
    DisplayNumberFieldModel,
  });
  engine.registerActions({
    aclCheck,
    dateDisplayFormat: dateTimeFormat,
    displayFieldComponent,
    fixed,
    numberFormat,
    overflowMode,
    titleField,
  });
  const manager = new DataSourceManager();
  manager.setFlowEngine(engine);
  manager.addDataSource({ key: 'main' });
  manager.getDataSource('main').addCollection({ name: collectionName, filterTargetKey: 'id', fields });
  engine.context.defineProperty('dataSourceManager', { value: manager });
  engine.context.defineProperty('acl', { value: { data: {} } });
  engine.context.defineProperty('flowSettingsEnabled', { value: false });
  engine.context.defineMethod('aclCheck', vi.fn().mockResolvedValue(true));

  const table = engine.createModel<TableBlockModel>({
    use: 'TableBlockModel',
    stepParams: { resourceSettings: { init: { dataSourceKey: 'main', collectionName } } },
    subModels: {
      columns: fields.map(({ name, model }) => ({
        use: 'TableColumnModel',
        stepParams: {
          fieldSettings: { init: { dataSourceKey: 'main', collectionName, fieldPath: name } },
          tableColumnSettings: { model: { use: model }, width: { width: 110 } },
        },
        subModels: { field: { use: model } },
      })),
    },
  });
  const cells: React.ReactElement[] = [];
  for (const column of table.subModels.columns) {
    if (!(column instanceof TableColumnModel)) throw new Error('Expected native table column');
    await column.dispatchEvent('beforeRender');
    const cell = column.getColumnProps()?.render?.(undefined, row, 0);
    if (!React.isValidElement(cell)) throw new Error('Expected native table cell');
    cells.push(<td key={column.uid}>{cell}</td>);
  }
  return render(
    <FlowEngineProvider engine={engine}>
      <table>
        <tbody>
          <tr>{cells}</tr>
        </tbody>
      </table>
    </FlowEngineProvider>,
  );
}

it.each([
  ['ordinary', 'Обычный'],
  ['rented', 'Арендованный'],
  ['voluntary', 'Добровольный'],
])('renders the %s category and both calendar dates in native permit table cells', async (category, label) => {
  await renderCells('permit_documents', permitFields, {
    id: '1',
    category,
    period_from: '2026-03-15',
    period_until: '2027-03-14',
  });
  await waitFor(() => {
    expect(screen.getAllByRole('cell').map((cell) => cell.textContent)).toEqual([label, '15.03.2026', '14.03.2027']);
  });
});

it('keeps an open-ended document date empty', async () => {
  await renderCells('permit_documents', permitFields, {
    id: '2',
    category: 'ordinary',
    period_from: '2026-03-15',
    period_until: null,
  });
  await waitFor(() => {
    expect(screen.getAllByRole('cell').map((cell) => cell.textContent)).toEqual(['Обычный', '15.03.2026', '']);
  });
});

it.each([
  [97161, '97161'],
  [null, ''],
])('renders FSA ID %s without digit grouping', async (fsa_id, expected) => {
  await renderCells('technical_regulations', regulationFields, { id: '3', fsa_id });
  await waitFor(() => expect(screen.getByRole('cell').textContent).toBe(expected));
});
