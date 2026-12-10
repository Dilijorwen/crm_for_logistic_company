/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { describe, expect, it } from 'vitest';
import {
  expiryNotification,
  expiryNotificationDates,
  statusNotification,
  terminationExpiryNotification,
} from '../PermitDocumentNotificationPolicy';

const document = { documentId: '42', title: 'ЕАЭС Д.42', validUntil: '2026-12-09', status: 'valid' } as const;

describe('permit document notifications', () => {
  it('uses the Vladivostok calendar and keeps the document valid through its last date', () => {
    expect(expiryNotificationDates(new Date('2026-12-09T14:00:00Z'))).toEqual({
      expiresInAWeek: '2026-12-17',
      expiredYesterday: '2026-12-09',
    });
    expect(expiryNotification(document, '2026-12-09')).toBeNull();
    expect(expiryNotification(document, '2026-12-10')).toMatchObject({
      key: '42:expired:2026-12-09',
      content: expect.stringContaining('Действителен'),
    });
  });

  it('keys reminders by the expiry date, skips unscheduled reminders and open-ended documents', () => {
    expect(expiryNotification(document, '2026-12-02')).toMatchObject({ key: '42:week:2026-12-09' });
    expect(expiryNotification({ ...document, validUntil: '2026-12-10' }, '2026-12-03')).toMatchObject({
      key: '42:week:2026-12-10',
    });
    expect(expiryNotification({ ...document, validUntil: null }, '2026-12-10')).toBeNull();
    expect(expiryNotification({ ...document, status: 'terminated' }, '2026-12-02')).toBeNull();
  });

  it('reports suspension despite a pinned tab and reports only automatic resumptions', () => {
    expect(
      statusNotification({ ...document, status: 'suspended', previousSection: 'active', section: 'active' }),
    ).toMatchObject({
      title: 'Документ приостановлен',
    });
    expect(statusNotification({ ...document, previousSection: 'archived', section: 'resumed' })).toMatchObject({
      title: 'Документ возобновлён',
    });
    expect(statusNotification({ ...document, previousSection: 'archived', section: 'archived' })).toBeNull();
  });

  it('can express termination and expiration in the same notice', () => {
    const terminated = { ...document, status: 'terminated' } as const;
    expect(terminationExpiryNotification(terminated, '2026-12-08')).toBeNull();
    expect(terminationExpiryNotification(terminated, '2026-12-09')).toMatchObject({
      key: '42:expired:2026-12-09',
      content: expect.stringContaining('Прекращен'),
    });
    expect(terminationExpiryNotification(terminated, '2026-12-10')).toEqual(
      expiryNotification(terminated, '2026-12-10'),
    );
  });
});
