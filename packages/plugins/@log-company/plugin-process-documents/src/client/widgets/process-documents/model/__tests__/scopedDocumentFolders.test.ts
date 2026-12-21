/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { expect, it } from 'vitest';
import { scopeArchivePath, scopedFolderPolicy } from '../scopedDocumentFolders';

it('выбирает архив с учётом владельца и ограничений на черновик', () => {
  expect(scopeArchivePath({ runId: '1', companyId: '2' })).toEqual(['run:1:2']);
  expect(scopeArchivePath({ companyId: '2', companyArea: 'contract:3' })).toEqual(['agreements:2:3']);
  expect(scopeArchivePath({ companyId: '2', companyArea: 'permits' })).toEqual(['company:2', 'permits:2']);
  expect(scopeArchivePath({ draftToken: 'token' })).toBeUndefined();
});

it('распознаёт системные папки только на соответствующем уровне', () => {
  const shipment = scopedFolderPolicy({ shipmentId: '1' }, null);
  const company = scopedFolderPolicy({ companyId: '2', companyArea: 'company' }, null);
  const nested = scopedFolderPolicy({ shipmentId: '1' }, '4');
  const cargo = { title: 'Карго' };
  const requests = { title: 'По запросу' };
  const corporate = { title: 'Учредительные документы' };
  expect(shipment.isManagedFolder(cargo, [])).toBe(true);
  expect(shipment.isManagedFolder(cargo, [requests])).toBe(false);
  expect(nested.isManagedFolder(cargo, [])).toBe(false);
  expect(company.isManagedFolder(cargo, [])).toBe(false);
  expect(company.isManagedFolder(requests, [])).toBe(true);
  expect(company.isManagedFolder(corporate, [requests])).toBe(true);
  expect(company.isManagedFolder(corporate, [cargo])).toBe(false);
});
