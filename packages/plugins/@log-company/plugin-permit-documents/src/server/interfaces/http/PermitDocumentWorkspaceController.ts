/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { createUserProvider, parseJsonTemplate } from '@nocobase/acl';
import type { Context, Next } from '@nocobase/actions';
import type { Filter } from '@nocobase/database';
import type { Plugin } from '@nocobase/server';
import type { ManualPermitDocumentWorkspaceSection } from '../../domain/permit-document/PermitDocumentWorkspacePolicy';

const COLLECTION = 'permit_documents';
const ACTION = 'moveWorkspaceSection';

interface WorkspaceMoveRepository {
  moveWorkspaceSection(id: string, section: ManualPermitDocumentWorkspaceSection, filter?: Filter): Promise<boolean>;
}

interface WorkspaceContext extends Context {
  can?: (options: { resource: string; action: string }) => { params?: { filter?: Filter } } | null;
}

export class PermitDocumentWorkspaceController {
  constructor(
    private readonly plugin: Plugin,
    private readonly repository: WorkspaceMoveRepository,
  ) {}

  register(): void {
    const resource = this.plugin.app.resourceManager.getResource(COLLECTION);
    resource.addAction(ACTION, (context, next) => this.move(context as unknown as WorkspaceContext, next));
    const update = this.plugin.app.acl.getAvailableAction('update');
    if (!update) return;
    const aliases = update.options.aliases ?? [];
    this.plugin.app.acl.setAvailableAction('update', {
      ...update.options,
      aliases: [...new Set([...(Array.isArray(aliases) ? aliases : [aliases]), ACTION])],
    });
  }

  private readonly move = async (context: WorkspaceContext, next: Next): Promise<void> => {
    const id: unknown = context.action?.params.filterByTk;
    const values: unknown = context.action?.params.values;
    if (
      (typeof id !== 'string' && typeof id !== 'number' && typeof id !== 'bigint') ||
      (typeof id === 'number' && !Number.isSafeInteger(id)) ||
      !/^[1-9]\d{0,18}$/.test(String(id)) ||
      BigInt(id) > 9223372036854775807n
    ) {
      context.throw(400, 'Выберите документ для перемещения.');
      return;
    }

    const section = values && typeof values === 'object' && 'section' in values ? values.section : undefined;
    if (section !== 'active' && section !== 'archived') {
      context.throw(422, 'Выберите вкладку «Действующие» или «Архив».');
      return;
    }

    if (!context.state?.currentUser) {
      context.throw(401, 'Войдите в систему, чтобы переместить документ.');
      return;
    }

    const permission = context.can?.({ resource: COLLECTION, action: 'update' });
    if (!permission) {
      context.throw(403, 'У вас нет права перемещать разрешительные документы.');
      return;
    }

    const rawFilter = permission.params?.filter;
    const accessFilter = rawFilter
      ? await parseJsonTemplate(rawFilter, {
          state: context.state,
          timezone: context.get('x-timezone'),
          userProvider: createUserProvider({
            db: context.db || this.plugin.db,
            currentUser: context.state.currentUser,
          }),
        })
      : undefined;
    const filter = accessFilter ?? rawFilter;
    let moved: boolean;
    try {
      moved = await this.repository.moveWorkspaceSection(String(id), section, filter);
    } catch (error) {
      this.plugin.app.logger.error('[permit-documents] Workspace move failed.', {
        documentId: String(id),
        errorName: error instanceof Error ? error.name : 'UnknownError',
      });
      context.throw(500, 'Не удалось переместить документ. Повторите попытку.');
      return;
    }
    if (!moved) {
      context.throw(404, 'Документ не найден или недоступен.');
      return;
    }
    context.status = 200;
    context.body = { section, manual: true };
    await next();
  };
}
