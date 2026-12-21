/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { useAPIClient } from '@nocobase/client';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { TelegramInvitation, TelegramStatus } from '../../../../shared/telegram';
import { type TelegramAction, telegramRequest } from '../api/telegram';

export function useTelegram() {
  const api = useAPIClient();
  const [status, setStatus] = useState<TelegramStatus>();
  const [invitation, setInvitation] = useState<TelegramInvitation>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const pending = useRef<{ action: TelegramAction }>();

  const run = useCallback(
    async (action: TelegramAction, silent = false) => {
      // A background status check must not swallow a click on "Отменить привязку".
      if (pending.current && (pending.current.action !== 'status' || action === 'status')) return;
      const request = { action };
      pending.current = request;
      if (!silent) setLoading(true);
      try {
        if (action === 'issue') {
          setInvitation(await telegramRequest(api, action));
        } else {
          const current = await telegramRequest(api, action);
          if (pending.current !== request) return;
          setStatus(current);
          if (current.linked || action !== 'status') setInvitation(undefined);
        }
        setError('');
      } catch {
        if (pending.current === request) setError('Не удалось обновить подключение. Повторите попытку.');
      } finally {
        if (pending.current === request) {
          pending.current = undefined;
          setLoading(false);
        }
      }
    },
    [api],
  );

  useEffect(() => {
    run('status');
  }, [run]);

  useEffect(() => {
    if (!invitation) return;
    const poll = window.setInterval(() => {
      if (document.visibilityState === 'visible') return run('status', true);
    }, 3000);
    const expire = window.setTimeout(
      () => {
        setInvitation(undefined);
        return run('status');
      },
      Math.max(0, invitation.expiresAt - Date.now()),
    );
    return () => {
      window.clearInterval(poll);
      window.clearTimeout(expire);
    };
  }, [invitation, run]);

  return { status, invitation, loading, error, run };
}
