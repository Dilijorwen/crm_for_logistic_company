/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => {
  const resource = vi.fn();
  return {
    context: {} as Record<string, unknown>,
    allowAll: true,
    list: vi.fn(),
    resource,
    api: { resource, request: vi.fn() },
  };
});
vi.mock('@nocobase/client', () => ({
  css: () => 'discussion-block',
  useACLRoleContext: () => ({ allowAll: state.allowAll, parseAction: () => ({ filter: { createdById: 'reader' } }) }),
  useAPIClient: () => state.api,
  useCurrentUserContext: () => ({ data: { data: { id: 'reader' } } }),
  useCollection: () => state.context.collection,
  useCollectionManager: () => undefined,
  useCollectionRecord: () => state.context.collectionRecord,
  useCurrentPopupRecord: () => undefined,
  useDataBlockProps: () => undefined,
  useFormBlockContext: () => state.context.form,
  useRecord: () => state.context.record,
}));
vi.mock('@nocobase/flow-engine', () => ({ useFlowContext: () => state.context.flow }));
vi.mock(
  '@log-company/plugin-process-governance/client',
  async () => import('../../../../../../../plugin-process-governance/src/client/shared/lib'),
);

import { ProcessDiscussionBlock } from '../ProcessDiscussionBlock';

beforeEach(() => {
  state.context = {};
  state.allowAll = true;
  state.list.mockReset().mockResolvedValue({ data: { data: [], meta: { count: 0 } } });
  state.resource.mockReset().mockReturnValue({ list: state.list });
  window.history.replaceState(null, '', '/admin');
  Element.prototype.scrollTo = vi.fn((_optionsOrX?: ScrollToOptions | number, _y?: number) => undefined);
});

afterEach(() => {
  vi.useRealTimers();
});

function discussionPage(count: number, { page, pageSize }: { page: number; pageSize: number }) {
  const newest = count - (page - 1) * pageSize;
  const data = Array.from({ length: Math.min(newest, pageSize) }, (_, index) => {
    const id = newest - index;
    return { id, text: `Сообщение №${id}`, createdAt: '2026-12-14T03:00:00Z' };
  });
  return { data: { data, meta: { count, allowedActions: { destroy: [count] } } } };
}

describe('discussion block shipment context', () => {
  it('без построчных прав не предлагает удаление для роли с ограничением по автору', async () => {
    state.allowAll = false;
    state.list.mockResolvedValue({
      data: {
        data: [{ id: '42', text: 'Чужой комментарий', createdBy: { id: 'another' }, createdAt: '2026-12-14' }],
        meta: { count: 1 },
      },
    });
    render(<ProcessDiscussionBlock processId="one" />);
    await screen.findByText('Чужой комментарий');
    expect(screen.queryByRole('button', { name: 'Удалить комментарий' })).toBeNull();
  });

  it('не опрашивает сервер в скрытой вкладке и после закрытия обсуждения', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    try {
      const { unmount } = render(<ProcessDiscussionBlock processId="one" />);
      await act(async () => vi.advanceTimersByTimeAsync(15000));
      expect(state.list).toHaveBeenCalledOnce();
      visibility.mockReturnValue('visible');
      fireEvent(document, new Event('visibilitychange'));
      await act(async () => vi.advanceTimersByTimeAsync(15000));
      expect(state.list).toHaveBeenCalledTimes(2);
      unmount();
      await act(async () => vi.advanceTimersByTimeAsync(15000));
      expect(state.list).toHaveBeenCalledTimes(2);
    } finally {
      visibility.mockRestore();
    }
  });

  it('после удаления в другой вкладке сохраняет доступ к старым сообщениям и обновляет все загруженные страницы', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    let count = 52;
    state.list.mockImplementation(async (params) => discussionPage(count, params));
    render(<ProcessDiscussionBlock processId="one" />);
    await screen.findByText('Сообщение №52');
    count = 51;
    await act(async () => vi.advanceTimersByTimeAsync(15000));
    expect(screen.queryByText('Сообщение №52')).toBeNull();
    fireEvent.click(screen.getByText('Загрузить предыдущие'));
    await screen.findByText('Сообщение №1');
    count = 50;
    await act(async () => vi.advanceTimersByTimeAsync(15000));
    expect(screen.queryByText('Сообщение №51')).toBeNull();
    expect(screen.getByText('Сообщение №1')).toBeVisible();
  });

  it('после удаления сохраняет вторую страницу и игнорирует запоздалый опрос', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    let count = 52;
    state.resource.mockReturnValue({ list: state.list, destroy: async () => count-- });
    state.list.mockImplementation(async (params) => discussionPage(count, params));
    render(<ProcessDiscussionBlock processId="one" />);
    fireEvent.click(await screen.findByText('Загрузить предыдущие'));
    await screen.findByText('Сообщение №1');
    let complete!: () => void;
    state.list.mockImplementationOnce((params) => {
      const stale = discussionPage(count, params);
      return new Promise((resolve) => {
        complete = () => resolve(stale);
      });
    });
    await act(async () => vi.advanceTimersByTimeAsync(15000));
    fireEvent.click(screen.getByRole('button', { name: 'Удалить комментарий' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Удалить' }));
    await waitFor(() => expect(screen.queryByText('Сообщение №52')).toBeNull());
    await act(async () => complete());
    expect(screen.getByText('Сообщение №1')).toBeVisible();
    expect(screen.queryByText('Сообщение №52')).toBeNull();
  });

  it('удаляет комментарий из обсуждения только после подтверждения', async () => {
    const destroy = vi.fn();
    state.resource.mockReturnValue({ list: state.list, destroy });
    state.list.mockResolvedValueOnce({
      data: {
        data: [{ id: '42', text: 'Исходный комментарий', createdAt: '2026-12-14T03:00:00Z' }],
        meta: { count: 1 },
      },
    });
    render(<ProcessDiscussionBlock processId="one" />);
    const remove = await screen.findByRole('button', { name: 'Удалить комментарий' });
    fireEvent.click(remove);
    expect(destroy).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: 'Удалить' }));
    await waitFor(() => expect(destroy).toHaveBeenCalledWith({ filterByTk: '42' }));
    await waitFor(() => expect(screen.queryByText('Исходный комментарий')).toBeNull());
  });

  it('keeps new text and files while the previous submission completes', async () => {
    let finish!: () => void;
    const create = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    state.resource.mockReturnValue({ list: state.list, create });
    state.api.request.mockResolvedValue({ data: { data: { id: 'attachment' } } });
    const { container } = render(<ProcessDiscussionBlock processId="one" />);
    const input = screen.getByRole('textbox');
    fireEvent.change(input, { target: { value: 'Первое' } });
    fireEvent.click(screen.getByRole('button', { name: /Отправить/ }));
    expect(create).toHaveBeenCalledTimes(1);
    fireEvent.change(input, { target: { value: 'Второе' } });
    const files = container.querySelector<HTMLInputElement>('input[type=file]');
    if (!files) throw new Error('Отсутствует поле выбора файлов');
    fireEvent.change(files, {
      target: { files: [new File(['abc'], 'next.pdf')] },
    });
    await screen.findByText('next.pdf');
    await act(async () => finish());
    expect(input).toHaveValue('Второе');
    expect(screen.getByText('next.pdf')).toBeVisible();
  });

  it('allows a new shipment to submit while a previous shipment is still sending', async () => {
    let finish!: () => void;
    const create = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    state.resource.mockReturnValue({ list: state.list, create });
    const { rerender } = render(<ProcessDiscussionBlock processId="one" />);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Первое' } });
    fireEvent.click(screen.getByRole('button', { name: /Отправить/ }));
    rerender(<ProcessDiscussionBlock processId="two" />);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Второе' } });
    expect(screen.getByRole('button', { name: /Отправить/ })).toBeEnabled();
    rerender(<ProcessDiscussionBlock processId="one" />);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Черновик' } });
    await act(async () => finish());
    expect(screen.getByRole('textbox')).toHaveValue('Черновик');
  });

  it('loads comments for the current shipment popup instead of its outer run', async () => {
    state.context = {
      collection: 'transport_runs',
      record: { id: 'run-9' },
      flow: { view: { inputArgs: { collectionName: 'shipments', filterByTk: 'shipment-4' } } },
    };
    state.list.mockResolvedValue({
      data: { data: [{ id: 'comment', text: 'Обсуждение поставки', createdAt: '2026-11-16' }], meta: { count: 1 } },
    });
    render(<ProcessDiscussionBlock />);
    await waitFor(() => expect(screen.getByText('Обсуждение поставки')).toBeInTheDocument());
    expect(state.resource).toHaveBeenCalledWith('shipments.comments', 'shipment-4');
    expect(state.resource).not.toHaveBeenCalledWith('shipments.comments', 'run-9');
  });

  it('does not load outer comments while the shipment create form is open', () => {
    state.context = { form: { collectionName: 'shipments', type: 'create' }, record: { id: 'outer' } };
    render(<ProcessDiscussionBlock processId="outer" />);
    expect(state.resource).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('Сначала сохраните');
  });
});
