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

const botUsername = 'glg_crm_test_bot';
const available = { data: { data: { linked: false, available: true, botUsername } } };
const connected = { data: { data: { linked: true, available: true, botUsername } } };
const url = 'https://t.me/glg_crm_test_bot?start=' + 'A'.repeat(43);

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
    expect(screen.getByText(/После подключения бот @glg_crm_test_bot/)).toBeTruthy();
    vi.useFakeTimers();
    await act(async () => {
      fireEvent.click(connect);
      fireEvent.click(connect);
    });
    expect(screen.getByRole('link', { name: 'Открыть @glg_crm_test_bot' }).getAttribute('href')).toBe(url);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(screen.getByText('Telegram подключён')).toBeTruthy();
    expect(screen.getByText(/Бот @glg_crm_test_bot пересылает/)).toBeTruthy();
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
    expect(screen.queryByText(/@/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Отключить Telegram' })).toBeTruthy();
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('requires explicit disconnection before replacing a previous or unidentified bot', async () => {
    api.request
      .mockResolvedValueOnce({ data: { linked: false, available: true, botUsername, requiresReconnect: true } })
      .mockResolvedValueOnce(available);
    render(createElement(TelegramSettings));
    expect(await screen.findByText('Нужно заново подключить Telegram')).toBeTruthy();
    expect(screen.queryByText('Telegram подключён')).toBeNull();
    expect(screen.queryByText('Подключить Telegram')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Отключить Telegram' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Отключить' }));
    expect(await screen.findByText('Подключить Telegram')).toBeTruthy();
    expect(api.request.mock.lastCall?.[0].url).toBe('myTelegram:disconnect');
  });

  it('discards the previous invitation when the active bot changes', async () => {
    api.request
      .mockResolvedValueOnce(available)
      .mockResolvedValueOnce({ data: { url, expiresAt: Date.now() + 300000 } })
      .mockResolvedValueOnce({ data: { linked: false, available: true, botUsername: 'glg_crm_bot' } });
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    render(createElement(TelegramSettings));
    const connect = await screen.findByText('Подключить Telegram');
    vi.useFakeTimers();
    await act(async () => {
      fireEvent.click(connect);
    });
    expect(screen.getByRole('link').getAttribute('href')).toBe(url);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByText(/После подключения бот @glg_crm_bot/)).toBeTruthy();
  });

  it('does not offer linking without a valid username', async () => {
    api.request.mockResolvedValueOnce({ data: { linked: false, available: true, botUsername: '../invalid' } });
    render(createElement(TelegramSettings));
    expect(await screen.findByText(/Не удалось обновить/)).toBeTruthy();
    expect(screen.queryByText('Подключить Telegram')).toBeNull();
  });

  it.each([
    'https://example.invalid/',
    url.replace('glg_crm_test_bot', 'glg_crm_bot'),
    url.replace('t.me/', 't.me.example.invalid/'),
    url.slice(0, -1),
    url + '&extra=value',
  ])('does not render an unexpected invitation %s', async (invalidUrl) => {
    api.request
      .mockResolvedValueOnce(available)
      .mockResolvedValueOnce({ data: { url: invalidUrl, expiresAt: Date.now() + 300000 } });
    render(createElement(TelegramSettings));
    fireEvent.click(await screen.findByText('Подключить Telegram'));
    expect(await screen.findByText(/Не удалось обновить/)).toBeTruthy();
    expect(screen.queryByRole('link')).toBeNull();
  });
});
