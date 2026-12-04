/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Database } from '@nocobase/database';
import { QueryTypes } from 'sequelize';

export async function installCargoConstraints(db: Database): Promise<void> {
  const sequelize = db.sequelize;
  const query = sequelize.getQueryInterface();
  await sequelize.transaction(async (transaction) => {
    const keys = [
      ['cargo_orders', 'client_id', 'russian_clients', 'RESTRICT', 'cargo_orders_client_fk'],
      ['cargo_orders', 'shipment_id', 'shipments', 'SET NULL', 'cargo_orders_shipment_fk'],
      ['process_documents', 'cargo_order_id', 'cargo_orders', 'RESTRICT', 'process_documents_cargo_order_fk'],
      [
        'process_document_folders',
        'cargo_order_id',
        'cargo_orders',
        'RESTRICT',
        'process_document_folders_cargo_order_fk',
      ],
    ] as const;
    for (const [table, column, target, onDelete, name] of keys) {
      // The documents plugin can also be upgraded independently, including after this migration.
      const columns = await sequelize.query(
        'SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = :table AND column_name = :column',
        { type: QueryTypes.SELECT, replacements: { table, column }, transaction },
      );
      if (!columns.length && table !== 'cargo_orders') continue;
      const present = await sequelize.query(
        'SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass(:table) AND conname = :name',
        { type: QueryTypes.SELECT, replacements: { table, name }, transaction },
      );
      if (!present.length) {
        await query.addConstraint(table, {
          type: 'foreign key',
          fields: [column],
          references: { table: target, field: 'id' },
          name,
          onDelete,
          onUpdate: 'RESTRICT',
          transaction,
        });
      }
    }
  });
}
