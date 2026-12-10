/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { permitDocumentToday } from './PermitDocumentCategoryPolicy';
import type { PermitDocumentStatus } from './PermitDocumentPolicy';

export interface PermitDocumentNotificationContext {
  documentId: string;
  title: string;
  validUntil: string | null;
  status: PermitDocumentStatus;
}

export interface PermitDocumentNotificationMessage {
  title: string;
  content: string;
}

export interface QueuedPermitDocumentNotification extends PermitDocumentNotificationMessage {
  key: string;
}

const STATUS_LABELS: Record<PermitDocumentStatus, string> = {
  valid: 'Действителен',
  suspended: 'Приостановлен',
  terminated: 'Прекращен',
};

function offsetDate(date: string, days: number): string {
  const result = new Date(`${date}T00:00:00.000Z`);
  result.setUTCDate(result.getUTCDate() + days);
  return result.toISOString().slice(0, 10);
}

export function expiryNotificationDates(now: Date) {
  const today = permitDocumentToday(now);
  return { expiresInAWeek: offsetDate(today, 7), expiredYesterday: offsetDate(today, -1) };
}

export function expiryNotification(
  document: PermitDocumentNotificationContext,
  today: string,
): QueuedPermitDocumentNotification | null {
  const { documentId, title, status, validUntil } = document;
  if (!validUntil) return null;
  const date = validUntil.split('-').reverse().join('.');
  if (validUntil < today) {
    return {
      key: `${documentId}:expired:${validUntil}`,
      title: 'Срок действия документа истёк',
      content: `Документ ${title}. Последний день действия — ${date}. Текущий статус — «${STATUS_LABELS[status]}».`,
    };
  }
  if (validUntil !== offsetDate(today, 7) || status === 'terminated') return null;
  return {
    key: `${documentId}:week:${validUntil}`,
    title: 'До окончания действия документа осталась неделя',
    content: `Срок действия документа ${title} заканчивается ${date}.`,
  };
}

export function statusNotification(
  document: PermitDocumentNotificationContext & { previousSection: string; section: string },
): PermitDocumentNotificationMessage | null {
  const { title, status, previousSection, section } = document;
  if (status === 'valid') {
    return section === 'resumed' && previousSection !== 'resumed'
      ? {
          title: 'Документ возобновлён',
          content: `Документ ${title} снова действителен и находится во вкладке «Возобновлённые».`,
        }
      : null;
  }
  return {
    title: status === 'suspended' ? 'Документ приостановлен' : 'Действие документа прекращено',
    content: `Статус документа ${title} изменился на «${STATUS_LABELS[status]}».`,
  };
}

export function terminationExpiryNotification(
  document: PermitDocumentNotificationContext,
  today: string,
): QueuedPermitDocumentNotification | null {
  const { documentId, title, validUntil } = document;
  if (document.status !== 'terminated' || !validUntil || validUntil < offsetDate(today, -1) || validUntil > today) {
    return null;
  }
  if (validUntil < today) return expiryNotification(document, today);
  return {
    key: `${documentId}:expired:${validUntil}`,
    title: 'Действие документа прекращено',
    content: `Документ ${title} получил статус «Прекращен» в последний день срока действия.`,
  };
}
