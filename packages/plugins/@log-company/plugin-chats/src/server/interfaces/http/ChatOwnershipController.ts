/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Context, Next } from '@nocobase/actions';
import type { Filter } from '@nocobase/database';
import type { Plugin } from '@nocobase/server';
import type { HandleDeletedUser } from '../../application/HandleDeletedUser';

interface DestroyPermission {
  skip?: boolean;
  can?: { params?: { filter?: Filter } } | null;
  parsedParams?: { filter?: Filter };
}

export class ChatOwnershipController {
  constructor(
    private readonly plugin: Plugin,
    private readonly handler: HandleDeletedUser,
  ) {}

  readonly options = async (context: Context, next: Next): Promise<void> => {
    const userId = String(context.action.params.userId ?? '');
    if (!/^[1-9]\d*$/.test(userId) || userId === '1') context.throw(403, 'Сотрудник недоступен для увольнения.');
    const users = this.plugin.db.getRepository('users');
    // Resolve the native destroy scope, including dynamic user filters and fixed constraints.
    const actionContext: Context = Object.assign(Object.create(context), {
      database: this.plugin.db,
      state: {
        ...context.state,
        currentRoles: context.state.currentRoles?.length
          ? context.state.currentRoles
          : [context.state.currentRole ?? 'anonymous'],
      },
      action: {
        name: 'destroy',
        actionName: 'destroy',
        resourceName: 'users',
        params: { filterByTk: userId },
        mergeParams() {
          // The ACL middleware stores the resolved filter in permission.parsedParams.
        },
      },
      getCurrentRepository: () => users,
    });
    await this.plugin.app.acl.getActionParams(actionContext);
    const permission: DestroyPermission | undefined = actionContext.permission;
    const scope = permission?.parsedParams?.filter ?? permission?.can?.params?.filter;
    if (
      (!permission?.can && !permission?.skip) ||
      !(await users.findOne({ fields: ['id'], filter: scope ? { $and: [{ id: userId }, scope] } : { id: userId } }))
    ) {
      context.throw(403, 'Сотрудник недоступен для увольнения.');
    }
    context.body = await this.handler.transferOptions(userId);
    await next();
  };
}
