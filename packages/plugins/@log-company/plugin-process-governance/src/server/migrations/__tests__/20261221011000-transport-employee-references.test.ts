/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { expect, it, vi } from 'vitest';
import EmployeeReferences from '../20261221011000-transport-employee-references';

it('keeps existing staff references and adds missing references without cascading deletion to the vehicle', async () => {
  const keys = [{ columnName: 'manager_id' }];
  const transaction = {};
  const addConstraint = vi.fn(async (_table: string, options: { fields: string[] }) => {
    keys.push({ columnName: options.fields[0] });
  });
  const sequelize = {
    getDialect: () => 'postgres',
    transaction: (run: (tx: object) => Promise<void>) => run(transaction),
    query: vi.fn(),
    getQueryInterface: () => ({ getForeignKeyReferencesForTable: async () => keys, addConstraint }),
  };
  const migration = new EmployeeReferences({ db: { sequelize } } as unknown as ConstructorParameters<
    typeof EmployeeReferences
  >[0]);
  await migration.up();
  await migration.up();
  expect(addConstraint).toHaveBeenCalledTimes(1);
  expect(addConstraint).toHaveBeenCalledWith(
    'transport_runs',
    expect.objectContaining({
      fields: ['declarant_id'],
      references: { table: 'users', field: 'id' },
      onDelete: 'SET NULL',
      transaction,
    }),
  );
});
