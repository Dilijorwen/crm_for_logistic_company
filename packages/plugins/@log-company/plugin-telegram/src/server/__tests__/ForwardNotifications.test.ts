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
import { chatText, type ChatPart, MAX_CHAT_CAPTION } from '../domain/TelegramChat';
import type { TelegramText } from '../domain/TelegramText';
import { NotificationWorker } from '../interfaces/NotificationWorker';

const createdAt = new Date('2026-12-21T14:26:00Z');
const footer = '\n\n22.12.2026 · 00:26';
const delivery: Delivery = {
  telegramId: '512',
  messageId: 'a47b10e3-a217-46bc-8636-029da00b8ace',
  title: '  Действие документа прекращено ',
  content: '  Документ 123  ',
  createdAt,
  attempts: 1,
};

function formattedText(message: TelegramText, kind: TelegramText['entities'][number]['type']) {
  return message.entities
    .filter(({ type }) => type === kind)
    .map(({ offset, length }) => message.text.slice(offset, offset + length));
}

describe('forwarding CRM notifications', () => {
  it('shows the CRM source, distinct title and original Vladivostok time without a read status', () => {
    const message = notificationText(' Тема & 📆 ', 'Текст\n<подробности>', createdAt);
    expect(message.text).toBe('🔔 Уведомление CRM\nТема & 📆\n\nТекст\n<подробности>' + footer);
    expect(formattedText(message, 'bold')).toEqual(['Тема & 📆']);
    expect(formattedText(message, 'blockquote')).toEqual(['Текст\n<подробности>']);
    expect(formattedText(message, 'italic')).toEqual(['22.12.2026 · 00:26']);
    expect(notificationText(' Тема ', 'Тема', createdAt).text).toBe('🔔 Уведомление CRM\nТема' + footer);
    expect(formattedText(notificationText('Тема', 'Тема', createdAt), 'blockquote')).toEqual([]);
    expect(notificationText('', 'Текст', createdAt).text).toBe('🔔 Уведомление CRM\n\nТекст' + footer);
    expect(formattedText(notificationText('', 'Текст', createdAt), 'blockquote')).toEqual(['Текст']);
    expect(notificationText('Уведомление CRM', '', createdAt).text).toBe('🔔 Уведомление CRM' + footer);
  });

  it('keeps the footer and complete formatting when the cut falls inside an emoji', () => {
    const prefix = '🔔 Уведомление CRM\n';
    const long = 'a'.repeat(4000 - prefix.length - footer.length - 2);
    const message = notificationText(long + '📆дата', 'полный текст', createdAt);
    expect(message.text).toBe(prefix + long + '…' + footer);
    expect(formattedText(message, 'bold')).toEqual([long + '…']);
    const longBody = notificationText('Тема', 'a'.repeat(5000), createdAt);
    expect(longBody.text).toHaveLength(4000);
    expect(longBody.text.endsWith('…' + footer)).toBe(true);
    expect(formattedText(longBody, 'blockquote')).toEqual([
      longBody.text.slice((prefix + 'Тема\n\n').length, -footer.length),
    ]);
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
    expect(sender.sendNotification).toHaveBeenCalledWith(
      '512',
      expect.objectContaining({
        text: '🔔 Уведомление CRM\nДействие документа прекращено\n\nДокумент 123' + footer,
      }),
    );
    expect(queue.finish).toHaveBeenLastCalledWith(delivery, null);
  });

  it('recovers on startup, groups new inbox IDs and ignores read events and other socket traffic', async () => {
    const queue: NotificationQueue = { collect: vi.fn(), claim: vi.fn().mockResolvedValue(null), finish: vi.fn() };
    const sender = { available: false, sendNotification: vi.fn() };
    const worker = new NotificationWorker(queue, sender, vi.fn());
    worker.start();
    worker.start();
    try {
      expect(queue.collect).not.toHaveBeenCalled();
      expect(queue.claim).not.toHaveBeenCalled();
      sender.available = true;
      await vi.waitFor(() => expect(queue.collect).toHaveBeenCalledOnce(), { timeout: 3000 });
      expect(queue.collect).toHaveBeenCalledWith();
      const id = delivery.messageId;
      worker.onMessage({
        message: { type: 'in-app-message:updated', payload: { id: '12608669-f6b4-40a8-ab30-7312729cf8df' } },
      });
      worker.onMessage({ message: { type: 'task', payload: { id: 'a79c10e1-f71c-41d7-a2c2-eca73ce5ccb0' } } });
      for (const value of ['invalid', id, id])
        worker.onMessage({ message: { type: 'in-app-message:created', payload: { id: value } } });
      await vi.waitFor(() => expect(queue.claim).toHaveBeenCalledTimes(2), { timeout: 3000 });
      expect(queue.collect).toHaveBeenCalledTimes(2);
      expect(queue.collect).toHaveBeenLastCalledWith([id]);
      expect(sender.sendNotification).not.toHaveBeenCalled();
    } finally {
      await worker.stop();
    }
  });
});

describe('Telegram chat templates', () => {
  const direct: ChatPart = { author: ' TEST ', isGroup: false, hasFile: false, part: 0, parts: 1 };

  it('distinguishes the quote from the actual answer even if the original was sent by the recipient', () => {
    const reply = { author: 'Борис', own: true, text: 'Во сколько\n🚛 будет на месте?', fileName: null };
    const message = chatText('', 'В 15:00', { ...direct, reply });
    const quote = 'Во сколько 🚛 будет на месте?';
    expect(message.text).toBe('💬 Чат CRM · TEST\nВы\n' + quote + '\n\nОтвет\nВ 15:00');
    expect(formattedText(message, 'bold')).toEqual(['TEST', 'Вы', 'Ответ']);
    expect(formattedText(message, 'blockquote')).toEqual([quote, 'В 15:00']);
  });

  it('keeps both authors out of the quotes and preserves the full multiline group answer', () => {
    const reply = { author: 'Анна', own: false, text: 'Приняли?', fileName: null };
    const answer = 'Да, 📦 на складе.\n\nЗаказ <42> & *готов*';
    const message = chatText('Склад', answer, { ...direct, isGroup: true, reply });
    expect(message.text).toBe('👥 Группа CRM · Склад\nTEST\nАнна\nПриняли?\n\nОтвет\n' + answer);
    expect(formattedText(message, 'bold')).toEqual(['Склад', 'TEST', 'Анна', 'Ответ']);
    expect(formattedText(message, 'blockquote')).toEqual(['Приняли?', answer]);
    const unavailable = chatText('', answer, { ...direct, reply: { ...reply, author: null } });
    expect(formattedText(unavailable, 'blockquote')).toEqual(['Исходное сообщение недоступно', answer]);
    expect(unavailable.text).not.toContain('Приняли?');
  });

  it('quotes a document by name and keeps the full reply caption within the Telegram limit', () => {
    const reply = { author: 'Иван', own: false, text: null, fileName: 'Заказ <42>.pdf' };
    const group = { ...direct, isGroup: true, hasFile: true, attachmentId: '23', reply };
    const message = chatText('Логистика', '', group);
    expect(message.text).toBe('👥 Группа CRM · Логистика\nTEST\nИван\n📎 Заказ <42>.pdf');
    expect(formattedText(message, 'blockquote')).toEqual(['📎 Заказ <42>.pdf']);
    const long = 'я'.repeat(500);
    const answer = 'а'.repeat(MAX_CHAT_CAPTION);
    const full = chatText(long, answer, { ...group, author: long, reply: { ...reply, author: long, text: long } });
    expect(full.text.length).toBeLessThanOrEqual(1024);
    expect(full.text.endsWith('…\n\nОтвет\n' + answer)).toBe(true);
    expect(formattedText(full, 'blockquote')).toEqual(['я'.repeat(149) + '…', answer]);
    expect(full.text).not.toContain('Заказ');
  });

  it('highlights the sender in direct messages, including each part of a long text', () => {
    const message = chatText('', 'Привет!', direct);
    expect(message.text).toBe('💬 Чат CRM · TEST\n\nПривет!');
    expect(formattedText(message, 'bold')).toEqual(['TEST']);
    expect(formattedText(message, 'blockquote')).toEqual(['Привет!']);
    const second = chatText('', 'Конец', { ...direct, part: 1, parts: 2 });
    expect(second.text).toBe('💬 Чат CRM · TEST · 2/2\n\nКонец');
    expect(formattedText(second, 'italic')).toEqual(['2/2']);
    expect(formattedText(second, 'blockquote')).toEqual(['Конец']);
  });

  it('highlights the group and keeps the author and file caption on separate lines', () => {
    const group = { ...direct, author: 'Иван\nПетров', isGroup: true, hasFile: true, attachmentId: '23' };
    const message = chatText('🚛 Отдел логистики', 'Машина на загрузке?', group);
    expect(message.text).toBe('👥 Группа CRM · 🚛 Отдел логистики\nИван Петров\n\nМашина на загрузке?');
    expect(formattedText(message, 'bold')).toEqual(['🚛 Отдел логистики', 'Иван Петров']);
    expect(formattedText(message, 'blockquote')).toEqual(['Машина на загрузке?']);
    const next = chatText('Проект', '', { ...group, part: 1 });
    expect(next.text).toBe('👥 Группа CRM · Проект\nИван Петров');
    expect(formattedText(next, 'blockquote')).toEqual([]);
    const large = chatText('я'.repeat(500), 'а'.repeat(MAX_CHAT_CAPTION), { ...group, author: 'б'.repeat(500) });
    expect(large.text.length).toBeLessThanOrEqual(1024);
  });
});
