/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { expect, it } from 'vitest';
import { processCatalogFolders, type ProcessCatalogRow } from '../ProcessCatalog';

it('передаёт даты и редакторов только для доступных узлов ВЭД без подмены данными родителя', () => {
  const row: ProcessCatalogRow = {
    processNumber: 8,
    createdAt: new Date('2026-03-01T04:00:00Z'),
    runId: '10',
    runNumber: 15,
    registration: null,
    runCreatedAt: '2026-03-02T03:00:00Z',
    runUpdatedAt: new Date('2026-03-03T03:00:00Z'),
    runUpdatedByName: 'Менеджер',
    shipmentId: '20',
    shipmentNumber: 25,
    shipmentUpdatedByName: 'Декларант',
    cardNumber: 1,
    companyId: '34',
  };
  const hidden = { ...row, companyId: '35', shipmentId: '21', cardNumber: 2, shipmentUpdatedByName: 'Скрыт' };
  const [year] = processCatalogFolders([hidden, row], new Set(['10']), new Set(['20']));
  const month = year.children?.[0];
  const process = month?.children?.[0];
  expect(year.createdAt).toBeUndefined();
  expect(month?.createdAt).toBeUndefined();
  expect(process?.createdAt).toBe('2026-03-01T04:00:00.000Z');
  expect(process?.items).toMatchObject([
    {
      id: '10',
      createdAt: row.runCreatedAt,
      updatedAt: '2026-03-03T03:00:00.000Z',
      updatedByName: 'Менеджер',
      cards: [{ id: '20', updatedByName: 'Декларант' }],
    },
  ]);
  expect(process?.items?.[0].cards?.[0].createdAt).toBeUndefined();
});
