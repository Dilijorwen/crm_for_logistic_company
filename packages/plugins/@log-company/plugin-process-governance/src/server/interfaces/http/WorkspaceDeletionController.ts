/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Context, Next } from '@nocobase/actions';
import type { Plugin } from '@nocobase/server';
import { DeleteWorkspaceShipments, WorkspaceDeletionError } from '../../application/logistics/DeleteWorkspaceShipments';
import { NocoBaseWorkspaceDeletion } from '../../infrastructure/persistence/nocobase/NocoBaseWorkspaceDeletion';
import { SHARED_DOCUMENTS_CONFLICT } from '../../../shared/workspaceDeletion';

function reportDocumentConflict(context: Context, error: unknown) {
  if (
    error instanceof Error &&
    error.name === 'ProcessDocumentsError' &&
    'code' in error &&
    error.code === SHARED_DOCUMENTS_CONFLICT.code &&
    'status' in error &&
    error.status === 409
  ) {
    context.throw(409, SHARED_DOCUMENTS_CONFLICT.message, { code: SHARED_DOCUMENTS_CONFLICT.code });
  }
}

export class WorkspaceDeletionController {
  constructor(private readonly plugin: Plugin) {}

  private canManageSelection(context: Context): boolean {
    return Boolean(
      context.state.currentUser &&
        ['shipments', 'transport_runs'].some((resource) => context.can?.({ resource, action: 'destroy' })),
    );
  }

  register(): void {
    this.plugin.app.acl.allow('logisticsWorkspace', 'destroyShipments', (context) =>
      Boolean(context.state.currentUser && context.can?.({ resource: 'shipments', action: 'destroy' })),
    );
    for (const action of ['destroySelection', 'deletionAvailability', 'previewDeletion']) {
      this.plugin.app.acl.allow('logisticsWorkspace', action, (context) => this.canManageSelection(context));
    }
    this.plugin.app.resourceManager.define({
      name: 'logisticsWorkspace',
      actions: {
        destroySelection: this.selectionAction(
          'executeSelection',
          'Не удалось удалить выбранные записи. Изменения отменены.',
        ),
        deletionAvailability: this.selectionAction('selectionAvailability', 'Не удалось проверить права на удаление.'),
        previewDeletion: this.selectionAction('previewSelection', 'Не удалось проверить последствия удаления.'),
        destroyShipments: async (context: Context, next) => {
          try {
            const values: unknown = context.action.params.values;
            const rowIds =
              values && typeof values === 'object' && !Array.isArray(values)
                ? (values as Record<string, unknown>).rowIds
                : undefined;
            context.body = await new DeleteWorkspaceShipments(
              new NocoBaseWorkspaceDeletion(this.plugin.db, context),
            ).execute(rowIds);
          } catch (error) {
            reportDocumentConflict(context, error);
            if (error instanceof WorkspaceDeletionError) {
              const status = error.code === 'INVALID_SELECTION' ? 400 : error.code === 'NOT_FOUND' ? 404 : 403;
              context.throw(status, error.message);
              return;
            }
            this.plugin.app.logger.error('[logistics-workspace] Failed to delete selected shipments', { error });
            context.throw(500, 'Не удалось удалить выбранные поставки. Изменения отменены.');
          }
          await next();
        },
      },
    });
  }

  private selectionAction(
    action: 'executeSelection' | 'selectionAvailability' | 'previewSelection',
    errorMessage: string,
  ) {
    return async (context: Context, next: Next) => {
      if (context.method !== 'POST') context.throw(405);
      if (!context.state.currentUser) context.throw(401);
      if (!this.canManageSelection(context)) context.throw(403, 'У вас нет права удалять ТС или поставки.');
      try {
        const deletion = new DeleteWorkspaceShipments(new NocoBaseWorkspaceDeletion(this.plugin.db, context));
        context.body = await deletion[action](context.action.params.values);
      } catch (error) {
        if (action === 'executeSelection') reportDocumentConflict(context, error);
        if (error instanceof WorkspaceDeletionError) {
          const statuses = { INVALID_SELECTION: 400, NOT_FOUND: 404, FORBIDDEN: 403, SELECTION_CHANGED: 409 };
          context.throw(statuses[error.code], error.message);
          return;
        }
        this.plugin.app.logger.error('[logistics-workspace] Failed to process deletion selection', { action, error });
        context.throw(500, errorMessage);
      }
      await next();
    };
  }
}
