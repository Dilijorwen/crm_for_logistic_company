/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Plugin } from '@nocobase/server';
import { CronJob } from 'cron';
import { expect, it, vi } from 'vitest';
import { PermitDocumentSyncScheduler } from '../PermitDocumentSyncScheduler';

it('schedules daily registry checks at 01:00 Moscow and calculates deadlines at Vladivostok midnight', async () => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date('2026-12-10T13:00:00Z'));
    const jobs = new Map<number, () => Promise<void>>();
    const plugin = {
      app: {
        on: vi.fn(),
        eventQueue: { subscribe: vi.fn() },
        cronJobManager: {
          addJob({ cronTime, timeZone, onTick }: { cronTime: string; timeZone: string; onTick: () => Promise<void> }) {
            const job = new CronJob(cronTime, onTick, null, false, timeZone);
            jobs.set(job.nextDate().toMillis(), onTick);
            return job;
          },
        },
      },
    } as unknown as Plugin;
    const synchronize = { execute: vi.fn() };
    const checkStatus = { execute: vi.fn() };
    const schedule = { enqueueDailyDue: vi.fn(), enqueueFinalDayChecks: vi.fn() };
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const lifecycle = { execute: vi.fn() };
    const deadlines = { execute: vi.fn() };
    const notifications = { deliverPending: vi.fn() };
    new PermitDocumentSyncScheduler(
      ...([
        plugin,
        synchronize,
        checkStatus,
        schedule,
        logger,
        lifecycle,
        deadlines,
        notifications,
      ] as unknown as ConstructorParameters<typeof PermitDocumentSyncScheduler>),
    ).register();

    const midnight = jobs.get(Date.parse('2026-12-10T14:00:00Z'));
    const dailyCheck = jobs.get(Date.parse('2026-12-10T22:00:00Z'));
    expect(dailyCheck).toBeDefined();
    await midnight?.();
    expect(lifecycle.execute).toHaveBeenCalledOnce();
    expect(deadlines.execute).toHaveBeenCalledOnce();
    expect(schedule.enqueueDailyDue).not.toHaveBeenCalled();
    await dailyCheck?.();
    expect(schedule.enqueueDailyDue).toHaveBeenCalledOnce();
  } finally {
    vi.useRealTimers();
  }
});
