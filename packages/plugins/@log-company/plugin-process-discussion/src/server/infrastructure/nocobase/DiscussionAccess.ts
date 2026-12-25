/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { createUserProvider, parseJsonTemplate } from '@nocobase/acl';
import type { Context } from '@nocobase/actions';
import type { Database, Model, Transaction } from '@nocobase/database';

export interface Permission {
  params?: {
    filter?: Record<string, unknown>;
    fields?: string[];
    appends?: string[];
    except?: string[];
    whitelist?: string[];
    blacklist?: string[];
  };
}
export type RunDiscussionContext = Context & {
  can?: (request: { resource: string; action: string }) => Permission | null;
};

export function canRead(permission: Permission | null | undefined, field: string) {
  const { fields, appends, except, whitelist, blacklist } = permission?.params ?? {};
  return Boolean(
    permission &&
      !except?.includes(field) &&
      !blacklist?.includes(field) &&
      (!whitelist || whitelist.includes(field)) &&
      ((!fields && !appends) || fields?.includes(field) || appends?.includes(field)),
  );
}

export async function visibleRows(
  db: Database,
  context: RunDiscussionContext,
  resource: string,
  criteria: Record<string, unknown>,
  fields: string[],
  transaction?: Transaction,
  appends?: string[],
): Promise<Model[]> {
  const permission = context.can?.({ resource, action: 'list' });
  if (!permission || !db.getCollection(resource)) return [];
  const scope = permission.params?.filter;
  const currentUser = context.state.currentUser;
  const filter = scope
    ? await parseJsonTemplate(scope, {
        state: context.state,
        timezone: context.get('x-timezone'),
        // The native provider always obtains a separate connection for $user fields.
        userProvider: transaction
          ? async ({ fields }) => {
              const names = fields.filter((field) => field && db.getFieldByPath('users.' + field));
              if (!currentUser || !names.length) return;
              return db.getRepository('users').findOne({ filterByTk: currentUser.id, fields: names, transaction });
            }
          : createUserProvider({ db, currentUser }),
      })
    : undefined;
  return db
    .getRepository(resource)
    .find({ filter: { $and: [filter ?? {}, criteria] }, fields, ...(appends && { appends }), transaction });
}
