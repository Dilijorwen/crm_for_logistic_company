/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { describe, expect, it, vi } from 'vitest';
import { ForwardNotifications, type Delivery, type NotificationQueue } from '../application/ForwardNotifications';
import { notificationText, nextAttempt } from '../domain/TelegramNotification';
import { NotificationWorker } from '../interfaces/NotificationWorker';

const delivery: Delivery = {
  telegramId: '512',
  messageId: 'a47b10e3-a217-46bc-8636-029da00b8ace',
  title: '  Действие документа прекращено ',
  content: '  Документ 123  ',
  attempts: 1,
};

describe('forwarding CRM notifications', () => {
  it('formats title and content once, preserves paragraphs and avoids splitting an emoji at the limit', () => {
    expect(notificationText(' Тема ', 'Тема')).toBe('Тема');
    expect(notificationText('', 'Текст\nподробности')).toBe('Уведомление CRM\n\nТекст\nподробности');
    const long = 'a'.repeat(3998);
    expect(notificationText(long + '📆дата', '')).toBe(long + '…');
  });

  it('retries transient errors with backoff, respects Telegram limits and stops after six attempts', () => {
    expect(nextAttempt(1, { status: 'retry' }, 0)).toEqual(new Date(5000));
    expect(nextAttempt(2, { status: 'retry' }, 0)).toEqual(new Date(15000));
    expect(nextAttempt(2, { status: 'retry', retryAfterSeconds: 35 }, 0)).toEqual(new Date(35000));
    expect(nextAttempt(6, { status: 'retry' }, 0)).toBeNull();
    expect(nextAttempt(1, { status: 'rejected' }, 0)).toBeNull();
  });

  it('finishes the claimed delivery and keeps notification content out of retry logs', async () => {
    const queue: NotificationQueue = { collect: vi.fn(), claim: vi.fn().mockResolvedValue(delivery), finish: vi.fn() };
    const sender = {
      sendNotification: vi.fn().mockResolvedValueOnce({ status: 'retry' }).mockResolvedValueOnce({ status: 'sent' }),
    };
    const warn = vi.fn();
    const forward = new ForwardNotifications(queue, sender, warn);
    await forward.execute();
    expect(queue.finish).toHaveBeenCalledWith(delivery, expect.any(Date));
    expect(JSON.stringify(warn.mock.calls)).not.toContain('Документ 123');
    await forward.execute();
    expect(sender.sendNotification).toHaveBeenCalledWith('512', 'Действие документа прекращено\n\nДокумент 123');
    expect(queue.finish).toHaveBeenLastCalledWith(delivery, null);
  });

  it('recovers on startup, groups new inbox IDs and ignores read events and other socket traffic', async () => {
    const queue: NotificationQueue = { collect: vi.fn(), claim: vi.fn().mockResolvedValue(null), finish: vi.fn() };
    const sender = { available: false, sendNotification: vi.fn() };
    const worker = new NotificationWorker(queue, sender, vi.fn());
    worker.start();
    worker.start();
    try {
      await vi.waitFor(() => expect(queue.collect).toHaveBeenCalledOnce());
      expect(queue.claim).not.toHaveBeenCalled();
      const id = delivery.messageId;
      worker.onMessage({
        message: { type: 'in-app-message:updated', payload: { id: '12608669-f6b4-40a8-ab30-7312729cf8df' } },
      });
      worker.onMessage({ message: { type: 'task', payload: { id: 'a79c10e1-f71c-41d7-a2c2-eca73ce5ccb0' } } });
      for (const value of ['invalid', id, id])
        worker.onMessage({ message: { type: 'in-app-message:created', payload: { id: value } } });
      sender.available = true;
      await vi.waitFor(() => expect(queue.claim).toHaveBeenCalledOnce(), { timeout: 3000 });
      expect(queue.collect).toHaveBeenCalledTimes(2);
      expect(queue.collect).toHaveBeenLastCalledWith([id]);
      expect(sender.sendNotification).not.toHaveBeenCalled();
    } finally {
      await worker.stop();
    }
  });
});
