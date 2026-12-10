/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { randomUUID } from 'node:crypto';
import type { Plugin } from '@nocobase/server';
import notificationsCollection from '../../collections/permitDocumentNotifications';
import { permitDocumentToday } from '../../domain/permit-document/PermitDocumentCategoryPolicy';
import {
  statusNotification,
  terminationExpiryNotification,
} from '../../domain/permit-document/PermitDocumentNotificationPolicy';
import type { NocoBasePermitDocumentNotifications } from '../../infrastructure/nocobase/NocoBasePermitDocumentNotifications';
import {
  PERMIT_DOCUMENT_WORKSPACE_STATUS_CHANGED,
  type PermitDocumentWorkspaceStatusChanged,
} from '../../infrastructure/nocobase/NocoBasePermitDocumentRepository';

export class PermitDocumentStatusNotifications {
  constructor(
    private readonly plugin: Plugin,
    private readonly notifications: NocoBasePermitDocumentNotifications,
  ) {}

  register(): void {
    this.plugin.db.on(PERMIT_DOCUMENT_WORKSPACE_STATUS_CHANGED, this.queueStatusNotification);
    this.plugin.app.resourceManager.use(
      async (context, next) => {
        // The inbox is the public read surface. Generic collection access must never expose or accept queued notices.
        if (context.action?.resourceName === notificationsCollection.name) context.throw(404);
        await next();
      },
      { tag: 'permit-document-notification-queue', before: 'acl' },
    );
  }

  dispose(): void {
    this.plugin.db.off(PERMIT_DOCUMENT_WORKSPACE_STATUS_CHANGED, this.queueStatusNotification);
  }

  private readonly queueStatusNotification = async (change: PermitDocumentWorkspaceStatusChanged): Promise<void> => {
    const notice = statusNotification(change);
    if (!notice) return;

    const expiry = terminationExpiryNotification(change, permitDocumentToday(change.checkedAt));
    // Share the expiry key with the daily job when this transition also ends the term.
    if (expiry && (await this.notifications.queueNotification(expiry, change.transaction))) return;
    await this.notifications.queueNotification(
      { ...notice, key: `${change.documentId}:status:${randomUUID()}` },
      change.transaction,
    );
  };
}
