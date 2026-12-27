/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { setTimeout as delay } from 'node:timers/promises';
import {
  ForwardNotifications,
  type NotificationQueue,
  type NotificationSender,
} from '../application/ForwardNotifications';

const RECOVERY_MS = 5 * 60_000;
const MAX_BATCH = 500;

interface MessageEvent {
  message?: { type?: string; payload?: { id?: unknown } };
}

export class NotificationWorker {
  private readonly pending = new Set<string>();
  private readonly forward: ForwardNotifications;
  private running?: Promise<void>;
  private controller?: AbortController;

  constructor(
    private readonly queue: NotificationQueue,
    private readonly bot: NotificationSender & { readonly available: boolean },
    private readonly warn: (message: string) => void,
  ) {
    this.forward = new ForwardNotifications(queue, bot, warn);
  }

  readonly onMessage = (event: MessageEvent): void => {
    if (this.pending.size >= MAX_BATCH || event?.message?.type !== 'in-app-message:created') return;
    const id = event.message.payload?.id;
    if (typeof id === 'string' && /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(id)) {
      this.pending.add(id);
    }
  };

  readonly onChatMessage = (id: unknown): void => {
    if (this.pending.size < MAX_BATCH && typeof id === 'string' && /^[1-9]\d{0,18}$/.test(id)) {
      this.pending.add(id);
    }
  };

  readonly start = (): void => {
    if (this.controller) return;
    this.controller = new AbortController();
    this.running = this.run(this.controller.signal);
  };

  readonly stop = async (): Promise<void> => {
    this.controller?.abort();
    await this.running;
    this.pending.clear();
    this.controller = undefined;
  };

  private async run(signal: AbortSignal): Promise<void> {
    let recoverAt = 0;
    while (!signal.aborted) {
      let wait = 1000;
      try {
        if (this.bot.available && (Date.now() >= recoverAt || this.pending.size >= MAX_BATCH)) {
          this.pending.clear();
          await this.queue.collect();
          recoverAt = Date.now() + RECOVERY_MS;
        } else if (this.bot.available && this.pending.size) {
          const ids = [...this.pending];
          this.pending.clear();
          await this.queue.collect(ids);
        }
        if (!signal.aborted && this.bot.available) await this.forward.execute();
      } catch {
        if (signal.aborted) return;
        this.warn('Не удалось обработать очередь уведомлений Telegram. Повторяем попытку.');
        wait = 10000;
      }
      try {
        await delay(wait, undefined, { signal });
      } catch (error) {
        if (!signal.aborted) throw error;
      }
    }
  }
}
