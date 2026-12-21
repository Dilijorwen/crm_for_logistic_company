/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TelegramSettings } from '../TelegramMenu';

const api = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('@nocobase/client', () => ({ useAPIClient: () => api }));

const available = { data: { data: { linked: false, available: true } } };
const connected = { data: { data: { linked: true, available: true } } };
const url = 'https://t.me/glg_crm_bot?start=' + 'A'.repeat(43);

beforeEach(() => {
  api.request.mockReset();
  vi.stubGlobal('matchMedia', () => ({ matches: false, addListener: vi.fn(), removeListener: vi.fn() }));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Telegram in the profile', () => {
  it('prepares the link once and shows the connection after Start', async () => {
    api.request
      .mockResolvedValueOnce(available)
      .mockResolvedValueOnce({ data: { url, expiresAt: Date.now() + 300000 } })
      .mockResolvedValueOnce(connected);
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    render(createElement(TelegramSettings));
    const connect = await screen.findByRole('button', { name: 'Подключить Telegram' });
    vi.useFakeTimers();
    await act(async () => {
      fireEvent.click(connect);
      fireEvent.click(connect);
    });
    expect(screen.getByRole('link', { name: 'Открыть @glg_crm_bot' }).getAttribute('href')).toBe(url);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(screen.getByText('Telegram подключён')).toBeTruthy();
    expect(screen.getByText(/выберите «Ответить»/)).toBeTruthy();
    expect(screen.queryByRole('link')).toBeNull();
    expect(api.request.mock.calls.map(([options]) => options.url)).toEqual([
      'myTelegram:status',
      'myTelegram:issue',
      'myTelegram:status',
    ]);
  });

  it('does not drop a cancellation or restore stale status when polling is in flight', async () => {
    let finish!: (value: typeof connected) => void;
    const pending = new Promise<typeof connected>((resolve) => {
      finish = resolve;
    });
    api.request
      .mockResolvedValueOnce(available)
      .mockResolvedValueOnce({ data: { url, expiresAt: Date.now() + 300000 } })
      .mockReturnValueOnce(pending)
      .mockResolvedValueOnce(available);
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    render(createElement(TelegramSettings));
    const connect = await screen.findByText('Подключить Telegram');
    vi.useFakeTimers();
    await act(async () => {
      fireEvent.click(connect);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    await act(async () => {
      fireEvent.click(screen.getByText('Отменить привязку'));
    });
    expect(api.request.mock.lastCall?.[0].url).toBe('myTelegram:cancel');
    await act(async () => {
      finish(connected);
    });
    expect(screen.getByText('Подключить Telegram')).toBeTruthy();
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('handles an unavailable bot and recovers after an error', async () => {
    api.request
      .mockRejectedValueOnce(new Error('error'))
      .mockResolvedValueOnce({ data: { linked: false, available: false } });
    render(createElement(TelegramSettings));
    fireEvent.click(await screen.findByText('Проверить ещё раз'));
    await waitFor(() => expect(screen.getByText(/Бот пока недоступен/)).toBeTruthy());
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('shows paused delivery for a linked account when the bot is offline', async () => {
    api.request.mockResolvedValueOnce({ data: { linked: true, available: false } });
    render(createElement(TelegramSettings));
    expect(await screen.findByText(/Доставка приостановлена/)).toBeTruthy();
    expect(screen.getByText(/заголовок и текст новых уведомлений CRM/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Отключить Telegram' })).toBeTruthy();
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('does not render a link to an unexpected destination', async () => {
    api.request
      .mockResolvedValueOnce(available)
      .mockResolvedValueOnce({ data: { url: 'https://example.invalid/', expiresAt: Date.now() + 300000 } });
    render(createElement(TelegramSettings));
    fireEvent.click(await screen.findByText('Подключить Telegram'));
    expect(await screen.findByText(/Не удалось обновить/)).toBeTruthy();
    expect(screen.queryByRole('link')).toBeNull();
  });
});
