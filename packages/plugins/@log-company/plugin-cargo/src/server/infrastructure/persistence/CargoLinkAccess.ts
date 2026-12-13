/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { checkFilterParams, createUserProvider, NoPermissionError, parseJsonTemplate } from '@nocobase/acl';
import type { Context } from '@nocobase/actions';
import type { Database, Filter, Model } from '@nocobase/database';
import { QueryTypes, type Transaction } from 'sequelize';
import type { CargoLinkCollection } from '../../application/AuthorizeCargoLinks';

export interface CargoContext extends Context {
  can?: (options: { resource: string; action: string }) => { params?: { filter?: Filter; fields?: string[] } } | null;
}

export class CargoLinkAccess {
  constructor(private readonly db: Database) {}

  async lockOrderRows(
    orderId: string,
    fields: string[],
    transaction: Transaction,
  ): Promise<Record<string, unknown> | null> {
    const row = await this.db.getModel('cargo_orders').findByPk(orderId, {
      attributes: fields,
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    return row?.get() ?? null;
  }

  async paymentCompanyInUse(id: string, transaction?: Transaction): Promise<boolean> {
    if (transaction) {
      await this.db.getModel('our_companies').findByPk(id, {
        attributes: ['id'],
        transaction,
        lock: transaction.LOCK.UPDATE,
      });
    }
    // Both numeric legacy IDs and current string IDs must match the complete JSON value.
    const sql =
      this.db.sequelize.getDialect() === 'sqlite'
        ? "SELECT 1 FROM cargo_orders, json_each(cargo_orders.payments) AS p WHERE CAST(json_extract(p.value, '$.company_id') AS TEXT) = :id LIMIT 1"
        : "SELECT 1 FROM cargo_orders, jsonb_array_elements(cargo_orders.payments::jsonb) AS p WHERE p->>'company_id' = :id LIMIT 1";
    const matches = await this.db.sequelize.query(sql, { replacements: { id }, type: QueryTypes.SELECT, transaction });
    return matches.length > 0;
  }

  async canLink(
    collection: CargoLinkCollection | 'cargo_orders',
    ids: string[],
    context?: CargoContext,
    transaction?: Transaction,
    requiredFields: string[] = [],
  ): Promise<boolean> {
    const idsFilter: Filter = { id: { $in: ids } };
    let filter = idsFilter;
    if (context) {
      const permission = context.can?.({ resource: collection, action: 'list' });
      if (!permission || !context.state.currentUser) return false;
      const fields = permission.params?.fields;
      if (fields && requiredFields.some((field) => !fields.includes(field))) return false;
      const scope = permission.params?.filter;
      if (scope) {
        try {
          checkFilterParams(this.db.getCollection(collection), scope);
        } catch (error) {
          if (error instanceof NoPermissionError) return false;
          throw error;
        }
        const rendered = await parseJsonTemplate(scope, {
          state: context.state,
          timezone: context.get('x-timezone'),
          userProvider: createUserProvider({ db: this.db, currentUser: context.state.currentUser }),
        });
        if (!rendered) return false;
        filter = { $and: [idsFilter, rendered] };
      }
    }
    const records: Model[] = await this.db.getRepository(collection).find({ fields: ['id'], filter, transaction });
    if (new Set(records.map((record) => String(record.get('id')))).size !== ids.length) return false;
    if (collection !== 'our_companies' || !transaction) return true;
    // Serialize payment writes with recipient deletion, without locking ACL joins.
    const locked = await this.db.getModel(collection).findAll({
      attributes: ['id'],
      where: { id: ids },
      order: [['id', 'ASC']],
      transaction,
      lock: transaction.LOCK.SHARE,
    });
    return locked.length === ids.length;
  }
}
