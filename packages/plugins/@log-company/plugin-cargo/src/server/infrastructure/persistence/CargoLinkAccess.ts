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
import type { Transaction } from 'sequelize';
import type { CargoLinkCollection } from '../../application/AuthorizeCargoLinks';

export interface CargoContext extends Context {
  can?: (options: { resource: string; action: string }) => { params?: { filter?: Filter } } | null;
}

export class CargoLinkAccess {
  constructor(private readonly db: Database) {}

  async canLink(
    collection: CargoLinkCollection,
    ids: string[],
    context?: CargoContext,
    transaction?: Transaction,
  ): Promise<boolean> {
    const idsFilter: Filter = { id: { $in: ids } };
    let filter = idsFilter;
    if (context) {
      const permission = context.can?.({ resource: collection, action: 'list' });
      if (!permission || !context.state.currentUser) return false;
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
    return new Set(records.map((record) => String(record.get('id')))).size === ids.length;
  }
}
