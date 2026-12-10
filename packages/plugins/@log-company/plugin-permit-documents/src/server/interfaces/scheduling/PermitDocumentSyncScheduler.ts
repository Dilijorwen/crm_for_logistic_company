/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { CronJob } from 'cron';
import type { Plugin } from '@nocobase/server';
import { CheckPermitDocumentStatus } from '../../application/CheckPermitDocumentStatus';
import { SchedulePermitDocumentSync } from '../../application/SchedulePermitDocumentSync';
import { SynchronizePermitDocument } from '../../application/SynchronizePermitDocument';
import type { RefreshPermitDocumentLifecycle } from '../../application/RefreshPermitDocumentLifecycle';
import type { NotifyPermitDocumentDeadlines } from '../../application/NotifyPermitDocumentDeadlines';
import type { PermitDocumentSyncMode } from '../../application/ports/PermitDocumentSyncQueue';
import type { SyncLogger } from '../../application/ports/PermitDocumentSyncSupport';
import {
  PERMIT_DOCUMENT_SYNC_CHANNEL,
  type PermitDocumentSyncMessage,
} from '../../infrastructure/nocobase/NocoBasePermitDocumentSyncQueue';
import type { NocoBasePermitDocumentNotifications } from '../../infrastructure/nocobase/NocoBasePermitDocumentNotifications';

const SCHEDULE_TIME_ZONE = 'Asia/Vladivostok';

export class PermitDocumentSyncScheduler {
  private readonly cronJobs: CronJob[] = [];

  constructor(
    private readonly plugin: Plugin,
    private readonly synchronize: SynchronizePermitDocument,
    private readonly checkStatus: CheckPermitDocumentStatus,
    private readonly schedule: SchedulePermitDocumentSync,
    private readonly logger: SyncLogger,
    private readonly lifecycle: RefreshPermitDocumentLifecycle,
    private readonly deadlines: NotifyPermitDocumentDeadlines,
    private readonly notifications: NocoBasePermitDocumentNotifications,
  ) {}

  register(): void {
    this.plugin.app.eventQueue.subscribe(PERMIT_DOCUMENT_SYNC_CHANNEL, {
      concurrency: 3,
      idle: () => true,
      process: async (message: unknown) => {
        const syncMessage = this.parseMessage(message);
        if (!syncMessage) {
          this.logger.warn('Ignored malformed permit document synchronization message.');
          return;
        }
        if (syncMessage.mode === 'STATUS_ONLY') {
          await this.checkStatus.execute(syncMessage.documentId);
          return;
        }
        await this.synchronize.execute(syncMessage.documentId);
      },
    });
    this.addJob('0 0 0 * * *', async () => {
      await this.runSafely('refresh local permit document status', () => this.lifecycle.execute());
      await this.runSafely('queue permit document deadline notices', () => this.deadlines.execute());
    });
    this.addJob(
      '0 0 1 * * *',
      () =>
        this.runSafely('schedule daily permit document synchronization', async () => {
          const count = await this.schedule.enqueueDailyDue();
          this.logger.info('Daily permit document synchronization scheduled.', { count });
        }),
      'Europe/Moscow',
    );
    this.addJob('0 0 18 * * *', () =>
      this.runSafely('schedule final-day permit document status checks', async () => {
        const count = await this.schedule.enqueueFinalDayChecks(this.notifications);
        this.logger.info('Final-day permit document status checks scheduled.', { count });
      }),
    );
    this.addJob('15 * * * * *', this.deliverNotifications);
    this.plugin.app.on('afterStart', this.recoverPending);
    this.plugin.app.on('beforeStop', this.unsubscribeQueue);
  }

  dispose(): void {
    this.unsubscribeQueue();
    for (const job of this.cronJobs) this.plugin.app.cronJobManager.removeJob(job);
    this.cronJobs.length = 0;
    this.plugin.app.off('afterStart', this.recoverPending);
    this.plugin.app.off('beforeStop', this.unsubscribeQueue);
  }

  private readonly recoverPending = async (): Promise<void> => {
    await this.runSafely('refresh local permit document status', () => this.lifecycle.execute());
    await this.runSafely('recover pending permit document synchronizations', async () => {
      const count = await this.schedule.recoverPending();
      this.logger.info('Pending permit document synchronizations recovered.', { count });
    });
    await this.runSafely('queue permit document deadline notices', () => this.deadlines.execute());
    await this.deliverNotifications();
  };

  private readonly deliverNotifications = (): Promise<void> =>
    this.runSafely('deliver permit document notices', async () => {
      await this.notifications.deliverPending();
    });

  private addJob(cronTime: string, onTick: () => Promise<void>, timeZone = SCHEDULE_TIME_ZONE): void {
    this.cronJobs.push(this.plugin.app.cronJobManager.addJob({ cronTime, timeZone, onTick }));
  }

  private async runSafely(operation: string, run: () => Promise<unknown>): Promise<void> {
    try {
      await run();
    } catch (error) {
      this.logger.error(`Failed to ${operation}.`, { errorName: error instanceof Error ? error.name : 'UnknownError' });
    }
  }

  private readonly unsubscribeQueue = (): void => {
    this.plugin.app.eventQueue.unsubscribe(PERMIT_DOCUMENT_SYNC_CHANNEL);
  };

  private parseMessage(message: unknown): PermitDocumentSyncMessage | null {
    if (message === null || typeof message !== 'object') {
      return null;
    }
    const documentId = (message as Partial<PermitDocumentSyncMessage>).documentId;
    if (typeof documentId !== 'string' || documentId.trim().length === 0) {
      return null;
    }
    const rawMode = (message as Partial<PermitDocumentSyncMessage>).mode;
    const mode: PermitDocumentSyncMode | null =
      rawMode === undefined ? 'FULL' : rawMode === 'FULL' || rawMode === 'STATUS_ONLY' ? rawMode : null;
    return mode ? { documentId, mode } : null;
  }
}
