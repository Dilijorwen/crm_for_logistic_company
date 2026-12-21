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
import type { Database, Filter } from '@nocobase/database';

export interface WorkspacePermission {
  params?: {
    fields?: string[];
    appends?: string[];
    except?: string[];
    filter?: Filter;
    whitelist?: string[];
    blacklist?: string[];
  };
}

export function permitsWorkspaceField(permission: WorkspacePermission, name: string, operation: 'read' | 'update') {
  const { fields, appends, except, whitelist, blacklist } = permission.params ?? {};
  if ((whitelist && !whitelist.includes(name)) || blacklist?.includes(name)) return false;
  if (operation === 'update') return !fields || fields.includes(name);
  // Projecting an explicit list of scalar fields bypasses the repository's default exclusions.
  if (except?.includes(name)) return false;
  return (!fields && !appends) || !!fields?.includes(name) || !!appends?.includes(name);
}

export async function workspaceScope(
  db: Database,
  context: { state?: Context['state']; get?: (header: string) => string },
  permission?: WorkspacePermission | null,
): Promise<Filter | undefined> {
  const filter = permission?.params?.filter;
  if (!filter) return;
  return (
    (await parseJsonTemplate(filter, {
      state: context.state,
      timezone: context.get?.('x-timezone'),
      userProvider: createUserProvider({ db, currentUser: context.state?.currentUser }),
    })) ?? filter
  );
}
