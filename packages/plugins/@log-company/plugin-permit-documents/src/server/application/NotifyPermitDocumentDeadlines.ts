/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { permitDocumentToday } from '../domain/permit-document/PermitDocumentCategoryPolicy';
import {
  expiryNotification,
  expiryNotificationDates,
  type PermitDocumentNotificationContext,
  type QueuedPermitDocumentNotification,
} from '../domain/permit-document/PermitDocumentNotificationPolicy';
import type { SyncClock } from './ports/PermitDocumentSyncSupport';

export interface PermitDocumentDeadlineStore {
  findForDeadlines(dates: readonly string[]): Promise<PermitDocumentNotificationContext[]>;
  queueNotification(notification: QueuedPermitDocumentNotification): Promise<boolean>;
}

export class NotifyPermitDocumentDeadlines {
  constructor(
    private readonly store: PermitDocumentDeadlineStore,
    private readonly clock: SyncClock,
  ) {}

  async execute(): Promise<void> {
    const now = this.clock.now();
    const today = permitDocumentToday(now);
    const { expiresInAWeek, expiredYesterday } = expiryNotificationDates(now);
    for (const document of await this.store.findForDeadlines([expiresInAWeek, expiredYesterday])) {
      const notice = expiryNotification(document, today);
      if (notice) await this.store.queueNotification(notice);
    }
  }
}
