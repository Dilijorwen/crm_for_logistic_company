/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => {
  const resource = vi.fn();
  return {
    getComponent: vi.fn(),
    context: {} as Record<string, unknown>,
    allowAll: true,
    list: vi.fn(),
    resource,
    api: { resource, request: vi.fn() },
  };
});
vi.mock('@nocobase/client', () => ({
  Plugin: class {},
  css: () => 'discussion-block',
  useACLRoleContext: () => ({ allowAll: state.allowAll, parseAction: () => ({ filter: { createdById: 'reader' } }) }),
  useApp: () => ({ getComponent: state.getComponent }),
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
  // Keep the dropdown and preview animation frames independent of mocked polling intervals.
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) =>
    window.setTimeout(() => callback(performance.now()), 16),
  );
  vi.stubGlobal('cancelAnimationFrame', window.clearTimeout.bind(window));
  state.getComponent.mockReset();
  state.context = {};
  state.allowAll = true;
  state.list.mockReset().mockResolvedValue({ data: { data: [], meta: { count: 0 } } });
  state.api.request.mockReset();
  state.resource.mockReset().mockReturnValue({ list: state.list });
  window.history.replaceState(null, '', '/admin');
  Element.prototype.scrollTo = vi.fn((_optionsOrX?: ScrollToOptions | number, _y?: number) => undefined);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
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
    expect(screen.queryByRole('button', { name: 'Действия с сообщением' })).toBeNull();
    fireEvent.contextMenu(screen.getByText('Чужой комментарий'));
    expect(screen.queryByRole('menu')).toBeNull();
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
    fireEvent.contextMenu(screen.getByText('Сообщение №52'));
    fireEvent.click(await screen.findByText('Удалить'));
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
    const menu = await screen.findByRole('button', { name: 'Действия с сообщением' });
    fireEvent.click(menu);
    fireEvent.click(await screen.findByText('Удалить'));
    await screen.findByText('Удалить комментарий?');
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

it('открывает вложение по выданному адресу, позволяет повторить и не предлагает действий без ссылки', async () => {
  vi.stubGlobal('open', vi.fn().mockReturnValue(null));
  const request = vi
    .fn()
    .mockResolvedValueOnce({ ok: false })
    .mockResolvedValueOnce({
      ok: true,
      blob: async () => ({ size: 12, slice: () => ({ text: async () => 'Текст документа' }) }),
    });
  vi.stubGlobal('fetch', request);
  try {
    state.list.mockResolvedValue({
      data: {
        data: [
          {
            id: '54',
            createdAt: '2026-12-14',
            attachment: [
              { id: 1, title: 'Акт', extname: '.txt', url: '/api/fileStorage:open?id=1', size: 1024 },
              { id: 2, title: 'Нет доступа.pdf' },
            ],
          },
        ],
        meta: { count: 1 },
      },
    });
    render(<ProcessDiscussionBlock processId="one" />);
    const open = await screen.findByRole('button', { name: 'Акт.txt' });
    expect(screen.getByText('1.0 КБ')).toBeVisible();
    expect(screen.queryByRole('button', { name: /Нет доступа/ })).toBeNull();
    expect(request).not.toHaveBeenCalled();
    fireEvent.click(open);
    fireEvent.click(await screen.findByRole('button', { name: 'Повторить' }));
    await waitFor(() => expect(screen.getByText('Текст документа')).toBeVisible());
    expect(request).toHaveBeenCalledTimes(2);
    expect(request).toHaveBeenCalledWith(
      window.location.origin + '/api/fileStorage:open?id=1',
      expect.objectContaining({ mode: 'same-origin' }),
    );
  } finally {
    vi.unstubAllGlobals();
  }
});

it('различает ТС и ДТ с одинаковым ID комментария и разрешает удаление только нужной строки', async () => {
  const shipment = {
    id: 7,
    text: 'Сообщение ДТ',
    createdAt: '2026-12-01T10:00:00',
    createdBy: { id: 'another', nickname: 'Анна' },
  };
  const run = { ...shipment, text: 'Сообщение ТС', canDestroy: false, createdBy: { id: 'reader', nickname: 'Максим' } };
  const destroy = vi.fn();
  const group = {
    runIds: ['11'],
    vehicles: [{ id: '11', registration_number: 'А101ВС', shipmentIds: ['22'] }],
    cardNumbers: { 22: 3 },
  };
  state.api.request.mockResolvedValue({ data: { data: [run] } });
  state.resource.mockImplementation((name: string) => ({
    get: async () => ({ data: { data: { id: '11' } } }),
    list: async () =>
      name === 'logistics_work_items'
        ? { data: { meta: { workspace: { trips: [group] } } } }
        : { data: { data: destroy.mock.calls.length ? [] : [shipment], meta: { allowedActions: { destroy: [7] } } } },
    destroy,
  }));
  render(<ProcessDiscussionBlock workspace={{ entity: 'run', id: '11' }} />);
  const log = screen.getByRole('log');
  await within(log).findByText('Сообщение ТС');
  expect(within(log).getByText(/ТС А101ВС/)).toBeVisible();
  expect(within(log).getByText(/Карточка ДТ №3/)).toBeVisible();
  expect(within(log).getByText('Сообщение ДТ')).toBeVisible();
  expect(within(log).getByText('Вы')).toBeVisible();
  expect(within(log).getByText('Анна')).toBeVisible();
  expect(within(log).getAllByRole('button', { name: 'Действия с сообщением' })).toHaveLength(1);
  fireEvent.contextMenu(within(log).getByText('Сообщение ТС'));
  expect(screen.queryByRole('menu')).toBeNull();
  fireEvent.contextMenu(within(log).getByText('Сообщение ДТ'));
  fireEvent.click(await screen.findByText('Удалить'));
  fireEvent.click(await screen.findByRole('button', { name: 'Удалить' }));
  await waitFor(() => expect(within(log).queryByText('Сообщение ДТ')).toBeNull());
  expect(destroy).toHaveBeenCalledWith({ filterByTk: 7 });
  expect(within(log).getByText('Сообщение ТС')).toBeVisible();
  expect(state.api.request.mock.calls.every(([request]) => request.url === 'workspaceRunDiscussion:list')).toBe(true);
});

it('привязывает завершившуюся загрузку и текст к исходной карточке при возврате', async () => {
  let finish!: () => void;
  const create = vi.fn().mockResolvedValue({});
  state.resource.mockReturnValue({ list: state.list, create });
  state.api.request.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = () => resolve({ data: { data: { id: '77' } } });
      }),
  );
  const { container, rerender } = render(<ProcessDiscussionBlock processId="one" />);
  const input = container.querySelector<HTMLInputElement>('input[type=file]');
  if (!input) throw new Error('Нет поля выбора файла');
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Черновик 1' } });
  fireEvent.change(input, { target: { files: [new File(['abc'], 'Акт.pdf')] } });
  expect(screen.getByRole('button', { name: 'Отправить' })).toBeDisabled();
  rerender(<ProcessDiscussionBlock processId="two" />);
  await act(async () => finish());
  expect(screen.queryByText('Акт.pdf')).toBeNull();
  expect(screen.getByRole('textbox')).toHaveValue('');
  rerender(<ProcessDiscussionBlock processId="one" />);
  expect(screen.getByText('Акт.pdf')).toBeVisible();
  expect(screen.getByRole('textbox')).toHaveValue('Черновик 1');
  fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' });
  await waitFor(() =>
    expect(create).toHaveBeenCalledWith({
      values: { shipment_id: 'one', shipment: { id: 'one' }, text: 'Черновик 1', attachment: ['77'] },
    }),
  );
  await waitFor(() => expect(screen.queryByText('Акт.pdf')).toBeNull());
});

it('не отправляет файл без подтверждённого ID и сохраняет текст при ошибке отправки', async () => {
  const create = vi.fn().mockRejectedValueOnce(new Error('Ошибка отправки')).mockResolvedValueOnce({});
  state.resource.mockReturnValue({ list: state.list, create });
  state.api.request.mockResolvedValueOnce({ data: { data: {} } });
  const { container } = render(<ProcessDiscussionBlock processId="one" />);
  const input = container.querySelector<HTMLInputElement>('input[type=file]');
  if (!input) throw new Error('Нет поля выбора файла');
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Для повторной отправки' } });
  fireEvent.change(input, { target: { files: [new File(['x'], 'Ошибка.pdf')] } });
  await screen.findByText(/Не удалось загрузить файл/);
  fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' });
  expect(create).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Убрать файл Ошибка.pdf' }));
  fireEvent.click(screen.getByRole('button', { name: 'Отправить' }));
  await screen.findByText('Ошибка отправки');
  expect(screen.getByRole('textbox')).toHaveValue('Для повторной отправки');
  fireEvent.click(screen.getByRole('button', { name: 'Отправить' }));
  await waitFor(() => expect(screen.getByRole('textbox')).toHaveValue(''));
  expect(create).toHaveBeenCalledTimes(2);
});

describe('Упоминания процесса', () => {
  function workspace() {
    const create = vi.fn().mockResolvedValue({});
    state.resource.mockImplementation((name: string) => ({
      get: async ({ filterByTk }: { filterByTk: string }) => ({ data: { data: { id: filterByTk } } }),
      list: async () =>
        name === 'logistics_work_items' ? { data: { meta: { workspace: { trips: [] } } } } : { data: { data: [] } },
      create,
    }));
    return create;
  }

  it('показывает исходного автора в общей карточке и сохраняет отметку для старых пересылок', async () => {
    workspace();
    state.api.request.mockResolvedValue({
      data: {
        data: [
          {
            id: 42,
            text: 'Пересланное повторно',
            forwardedFrom: 'Елена',
            fromChat: true,
            processNumber: 47,
            createdBy: { id: 5, nickname: 'Максим' },
          },
          {
            id: 43,
            text: 'Текст из чата',
            processNumber: 47,
            fromChat: true,
            createdBy: { id: 5, nickname: 'Максим' },
          },
        ],
      },
    });
    render(<ProcessDiscussionBlock workspace={{ entity: 'run', id: '11' }} />);
    const feed = within(screen.getByRole('log'));
    expect(await feed.findByText('Текст из чата')).toBeVisible();
    expect(feed.getByText('Переслано · Елена')).toBeVisible();
    expect(feed.getByText(/Процесс №47 · Переслано из чата/)).toBeVisible();
    expect(feed.queryByRole('link')).toBeNull();
  });

  it('повторяет обычную отправку с тем же ключом и создаёт новый ключ для следующего сообщения', async () => {
    const create = workspace();
    state.api.request.mockResolvedValue({ data: { data: [] } });
    create.mockRejectedValueOnce(new Error('Ошибка сохранения'));
    render(<ProcessDiscussionBlock workspace={{ entity: 'run', id: '11' }} />);
    const textbox = screen.getByRole('textbox');
    const send = () => fireEvent.click(screen.getByRole('button', { name: 'Отправить' }));
    fireEvent.change(textbox, { target: { value: 'Готово' } });
    send();
    await screen.findByText('Ошибка сохранения');
    send();
    await waitFor(() => expect(textbox).toHaveValue(''));
    expect(create.mock.calls[0][0].values.requestId).toEqual(expect.any(String));
    expect(create.mock.calls[1]).toEqual(create.mock.calls[0]);
    fireEvent.change(textbox, { target: { value: 'Готово' } });
    send();
    await waitFor(() => expect(textbox).toHaveValue(''));
    expect(create.mock.calls[2][0].values.requestId).not.toEqual(create.mock.calls[0][0].values.requestId);
  });

  it('после потери ответа и смены процесса повторяет запрос исходного черновика без дубля', async () => {
    const create = workspace();
    state.api.request.mockResolvedValue({ data: { data: [] } });
    create.mockRejectedValueOnce(new Error('Потерян ответ'));
    const block = (id: string) => <ProcessDiscussionBlock workspace={{ entity: 'run', id }} />;
    const { rerender } = render(block('11'));
    const send = () => fireEvent.click(screen.getByRole('button', { name: 'Отправить' }));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Сверено' } });
    send();
    await screen.findByText('Потерян ответ');
    rerender(block('12'));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Сверено' } });
    send();
    await waitFor(() => expect(screen.getByRole('textbox')).toHaveValue(''));
    rerender(block('11'));
    expect(screen.getByRole('textbox')).toHaveValue('Сверено');
    send();
    await waitFor(() => expect(screen.getByRole('textbox')).toHaveValue(''));
    expect(create.mock.calls[1][0].values.requestId).not.toEqual(create.mock.calls[0][0].values.requestId);
    expect(create.mock.calls[2]).toEqual(create.mock.calls[0]);
  });

  it('не переносит ключ отклонённого запроса на текст, набранный до получения ошибки', async () => {
    let fail!: (error: Error) => void;
    const create = workspace();
    create.mockReturnValueOnce(new Promise((_resolve, reject) => (fail = reject)));
    state.api.request.mockResolvedValue({ data: { data: [{ id: 8, runId: '11', text: 'Начало обсуждения' }] } });
    render(<ProcessDiscussionBlock workspace={{ entity: 'run', id: '11' }} />);
    await screen.findByText('Начало обсуждения');
    const textbox = screen.getByRole('textbox');
    const send = () => fireEvent.click(screen.getByRole('button', { name: 'Отправить' }));
    fireEvent.change(textbox, { target: { value: 'Сверено' } });
    send();
    fireEvent.change(textbox, { target: { value: 'Сверено повторно' } });
    await act(async () => fail(new Error('Ошибка сохранения')));
    expect(screen.getByText('Ошибка сохранения')).toBeVisible();
    expect(textbox).toHaveValue('Сверено повторно');
    send();
    await waitFor(() => expect(textbox).toHaveValue(''));
    expect(create.mock.calls[1][0].values.requestId).not.toEqual(create.mock.calls[0][0].values.requestId);
  });

  it('обновление ленты не скрывает ошибку отправки, успешный повтор убирает предупреждение', async () => {
    const create = workspace();
    create.mockRejectedValueOnce(new Error('Не удалось отправить'));
    let finish!: (value: unknown) => void;
    state.api.request
      .mockReturnValueOnce(new Promise((resolve) => (finish = resolve)))
      .mockResolvedValue({ data: { data: [] } });
    render(<ProcessDiscussionBlock workspace={{ entity: 'run', id: '11' }} />);
    const textbox = screen.getByRole('textbox');
    const send = () => fireEvent.click(screen.getByRole('button', { name: 'Отправить' }));
    fireEvent.change(textbox, { target: { value: 'Сверено' } });
    send();
    await screen.findByText('Не удалось отправить');
    await act(async () => finish({ data: { data: [{ id: 8, runId: '11', text: 'Новый комментарий' }] } }));
    await screen.findByText('Новый комментарий');
    expect(screen.getByText('Не удалось отправить')).toBeVisible();
    expect(textbox).toHaveValue('Сверено');
    send();
    await waitFor(() => expect(textbox).toHaveValue(''));
    expect(screen.queryByText('Не удалось отправить')).toBeNull();
  });

  it('убирает опубликованное вложение только из черновика после явного действия и повторяет отправку без файла', async () => {
    const create = workspace();
    const conflict = {
      response: { status: 409, data: { errors: [{ code: 'ATTACHMENT_IN_USE', message: 'Файл уже прикреплён' }] } },
    };
    const discard = vi
      .fn()
      .mockRejectedValueOnce({ response: { status: 409, data: { errors: [{ code: 'OTHER' }] } } })
      .mockRejectedValueOnce({ response: { status: 403, data: conflict.response.data } })
      .mockRejectedValueOnce(conflict);
    state.api.request.mockImplementation(async ({ url, data }) => {
      if (url.startsWith('attachments:create')) return { data: { data: { id: '77' } } };
      if (url === 'processDiscussionAttachments:discard') return discard(data);
      return { data: { data: [] } };
    });
    create.mockRejectedValueOnce(new Error('Потерян ответ')).mockRejectedValueOnce(conflict);
    const { container } = render(<ProcessDiscussionBlock workspace={{ entity: 'run', id: '11' }} />);
    const input = container.querySelector<HTMLInputElement>('input[type=file]');
    if (!input) throw new Error('Нет поля выбора файла');
    const text = screen.getByRole('textbox');
    const button = screen.getByRole('button', { name: 'Отправить' });
    fireEvent.change(text, { target: { value: 'Сверено' } });
    fireEvent.change(input, { target: { files: [new File(['abc'], 'Акт.pdf')] } });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    await screen.findByText('Потерян ответ');
    fireEvent.change(text, { target: { value: 'Сверено с бухгалтерией' } });
    fireEvent.click(button);
    await screen.findByText('Файл уже прикреплён');
    expect(create).toHaveBeenCalledTimes(2);
    expect(create.mock.calls[0][0].values.requestId).not.toBe(create.mock.calls[1][0].values.requestId);
    expect(create.mock.calls[1][0].values.attachmentIds).toEqual(['77']);
    const remove = () => screen.getByRole('button', { name: 'Убрать файл Акт.pdf' });
    for (const count of [1, 2]) {
      fireEvent.click(remove());
      await waitFor(() => expect(button).toBeEnabled());
      expect(discard).toHaveBeenCalledTimes(count);
      expect(remove()).toBeEnabled();
    }
    fireEvent.click(remove());
    await waitFor(() => expect(screen.queryByText('Акт.pdf')).toBeNull());
    expect(discard).toHaveBeenLastCalledWith({ attachmentId: '77' });
    expect(create).toHaveBeenCalledTimes(2);
    expect(text).toHaveValue('Сверено с бухгалтерией');
    fireEvent.click(button);
    await waitFor(() => expect(text).toHaveValue(''));
    expect(create.mock.calls[2][0].values).toMatchObject({ text: 'Сверено с бухгалтерией', attachmentIds: [] });
  });

  it('смена вложений после ошибки обновляет ключ сообщения с упоминанием', async () => {
    const create = workspace();
    state.api.request.mockImplementation(async ({ url }) => {
      if (url.endsWith('mentionOptions'))
        return { data: { data: { options: [{ type: 'user', id: '4', label: 'Анна' }] } } };
      if (url.startsWith('attachments:create')) return { data: { data: { id: '77' } } };
      return { data: { data: [] } };
    });
    create.mockRejectedValueOnce(new Error('Потерян ответ'));
    const { container } = render(<ProcessDiscussionBlock workspace={{ entity: 'run', id: '11' }} />);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Проверить @Ан' } });
    fireEvent.click(await screen.findByRole('option'));
    const send = screen.getByRole('button', { name: 'Отправить' });
    fireEvent.click(send);
    await screen.findByText('Потерян ответ');
    const input = container.querySelector<HTMLInputElement>('input[type=file]');
    if (!input) throw new Error('Нет поля выбора файла');
    fireEvent.change(input, { target: { files: [new File(['abc'], 'Акт.pdf')] } });
    await waitFor(() => expect(send).toBeEnabled());
    fireEvent.click(send);
    await waitFor(() => expect(create).toHaveBeenCalledTimes(2));
    const first = create.mock.calls[0][0].values;
    const second = create.mock.calls[1][0].values;
    expect(second.attachmentIds).toEqual(['77']);
    expect(second.mentions).toEqual(first.mentions);
    expect(second.requestId).not.toEqual(first.requestId);
  });

  it('отмечает только видимые уведомления в активной вкладке и повторяет отметку при сбое', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const watchers = new Map<Element, (visible: boolean) => void>();
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(private readonly callback: (entries: Partial<IntersectionObserverEntry>[]) => void) {}
        observe(target: Element) {
          watchers.set(target, (isIntersecting) => this.callback([{ target, isIntersecting }]));
        }
        unobserve(target: Element) {
          watchers.delete(target);
        }
        disconnect() {}
      },
    );
    workspace();
    const update = vi.fn().mockRejectedValueOnce(new Error('Сеть')).mockResolvedValue({});
    const rows = [1, 2].map((id) => ({ id, text: 'Текст ' + id, notificationId: 'notice-' + id, processNumber: 7 }));
    state.api.request.mockImplementation(async (request) =>
      request.action === 'updateMyOwn' ? update(request) : { data: { data: rows } },
    );
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    try {
      render(<ProcessDiscussionBlock workspace={{ entity: 'run', id: '11' }} />);
      const element = (await screen.findByText('Текст 1')).closest('[data-message]');
      if (!element) throw new Error('В ленте нет сообщения');
      expect(watchers.has(element)).toBe(false);
      visibility.mockReturnValue('visible');
      fireEvent(document, new Event('visibilitychange'));
      await waitFor(() => expect(watchers.has(element)).toBe(true));
      watchers.get(element)?.(false);
      expect(update).not.toHaveBeenCalled();
      watchers.get(element)?.(true);
      expect(update).toHaveBeenCalledWith(
        expect.objectContaining({
          resource: 'notificationInAppMessages',
          action: 'updateMyOwn',
          params: { filter: { id: { $in: ['notice-1'] }, status: 'unread' }, values: { status: 'read' } },
        }),
      );
      expect(watchers.has(element)).toBe(false);
      await act(async () => vi.advanceTimersByTimeAsync(15000));
      watchers.get(element)?.(true);
      expect(update).toHaveBeenCalledTimes(2);
    } finally {
      visibility.mockRestore();
    }
  });

  it('выбирает нужного сотрудника клавиатурой, сохраняет разметку черновика и повторяет запрос без копии', async () => {
    const create = workspace();
    const options = [
      { type: 'user', id: '4', label: 'Анна', detail: 'anna1' },
      { type: 'user', id: '8', label: 'Анна', detail: 'anna2' },
    ];
    state.api.request.mockImplementation(async ({ url, params }) =>
      url.endsWith('mentionOptions')
        ? { data: { data: { options: params.query === 'нет' ? [] : options } } }
        : { data: { data: [] } },
    );
    const { rerender } = render(<ProcessDiscussionBlock workspace={{ entity: 'run', id: '11' }} />);
    const textbox = screen.getByRole('textbox');
    fireEvent.change(textbox, { target: { value: '  Проверить @Ан' } });
    await screen.findByText(/anna2/);
    fireEvent.keyDown(textbox, { key: 'ArrowDown' });
    fireEvent.keyDown(textbox, { key: 'Enter' });
    expect(textbox).toHaveValue('  Проверить @Анна ');
    expect(create).not.toHaveBeenCalled();
    fireEvent.change(textbox, { target: { value: '  Проверить @Анна @нет' } });
    await screen.findByText('Совпадений нет');
    fireEvent.keyDown(textbox, { key: 'Escape' });
    expect(screen.queryByRole('listbox')).toBeNull();
    fireEvent.change(textbox, { target: { value: '  Проверить @Анна @' } });
    fireEvent.click((await screen.findAllByRole('option'))[0]);
    rerender(<ProcessDiscussionBlock workspace={{ entity: 'run', id: '12' }} />);
    expect(screen.getByRole('textbox')).toHaveValue('');
    rerender(<ProcessDiscussionBlock workspace={{ entity: 'run', id: '11' }} />);
    expect(screen.getByRole('textbox')).toHaveValue('  Проверить @Анна @Анна ');
    create.mockRejectedValueOnce(new Error('Ошибка сохранения'));
    fireEvent.click(screen.getByRole('button', { name: 'Отправить' }));
    await screen.findByText('Ошибка сохранения');
    expect(create.mock.calls[0][0].values).toMatchObject({
      runId: '11',
      text: 'Проверить @ @',
      requestId: expect.any(String),
      mentions: [
        { type: 'user', id: '8', offset: 10 },
        { type: 'user', id: '4', offset: 12 },
      ],
    });
    fireEvent.click(screen.getByRole('button', { name: 'Отправить' }));
    await waitFor(() => expect(screen.getByRole('textbox')).toHaveValue(''));
    expect(create.mock.calls[1]).toEqual(create.mock.calls[0]);
  });

  it('открывает старое сообщение по уведомлению и запрашивает актуальную карточку без передачи ID объекта', async () => {
    workspace();
    const rows = Array.from({ length: 50 }, (_, i) => ({ id: 100 - i, text: 'Позже', createdAt: '2026-12-20' }));
    const old = {
      id: 3,
      createdAt: '2026-12-01',
      text: 'Проверьте @ и @',
      mentions: [
        { type: 'shipment', offset: 10, label: 'ДТ №3' },
        { offset: 14, label: 'Запись недоступна' },
      ],
    };
    state.api.request.mockImplementation(async ({ url, params }) =>
      url.endsWith('openMention')
        ? { data: { data: { url: '/admin/lclogworkspace/view/lcwsshippagepopup/filterbytk/6' } } }
        : { data: { data: params.focusId === '3' ? [...rows, old] : rows, meta: { count: 80 } } },
    );
    const replace = vi.fn();
    const popup = vi.spyOn(window, 'open').mockReturnValue({ location: { replace } } as unknown as Window);
    try {
      render(<ProcessDiscussionBlock workspace={{ entity: 'run', id: '11' }} focusId="3" />);
      expect(await screen.findByText('Запись недоступна')).toBeVisible();
      expect(screen.queryByRole('button', { name: 'Запись недоступна' })).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: '@ДТ №3' }));
      await waitFor(() =>
        expect(replace).toHaveBeenCalledWith('/admin/lclogworkspace/view/lcwsshippagepopup/filterbytk/6'),
      );
      expect(state.api.request).toHaveBeenCalledWith(
        expect.objectContaining({ params: { runId: '11', commentId: 3, offset: 10 } }),
      );
    } finally {
      popup.mockRestore();
    }
  });

  it('оставляет обычный текст в самостоятельной карточке поставки', async () => {
    render(<ProcessDiscussionBlock processId="one" />);
    await waitFor(() => expect(screen.getByRole('log')).toHaveAttribute('aria-busy', 'false'));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '@Анна' } });
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(state.api.request).not.toHaveBeenCalled();
  });
});

it.each(['ПКМ', 'троеточие'])('через %s открывает одно меню и пересылает только сохранённый текст', async (trigger) => {
  state.getComponent.mockImplementation((name: string) =>
    name === 'DiscussionForwardDialog'
      ? ({ source, onClose }: { source: { kind: string; id: string; ownerId: string }; onClose(): void }) => (
          <button onClick={onClose}>{[source.kind, source.id, source.ownerId].join('-')}</button>
        )
      : undefined,
  );
  state.list.mockResolvedValue({
    data: {
      data: [
        { id: 15, text: 'Сохранено', createdBy: { id: 'reader' } },
        { id: 16, text: ' ', attachment: [{ id: 7, title: 'Без ссылки.pdf' }] },
      ],
      meta: { allowedActions: { destroy: [15] } },
    },
  });
  render(<ProcessDiscussionBlock processId="20" />);
  const text = await screen.findByText('Сохранено');
  const menu = screen.getByRole('button', { name: 'Действия с сообщением' });
  expect(screen.queryByRole('button', { name: 'Удалить комментарий' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Переслать' })).toBeNull();
  expect(screen.queryByText('shipment-15-20')).toBeNull();
  if (trigger === 'ПКМ') fireEvent.contextMenu(text);
  else fireEvent.click(menu);
  const forward = await screen.findByText('Переслать');
  await waitFor(() => expect(screen.getByText('Удалить')).toBeVisible());
  fireEvent.click(forward);
  const close = await screen.findByRole('button', { name: 'shipment-15-20' });
  expect(screen.queryByText('shipment-16-20')).toBeNull();
  fireEvent.click(close);
  expect(screen.queryByText('shipment-15-20')).toBeNull();
});

it('по ПКМ на единственном файле открывает меню сообщения без второго троеточия и без лишних прав', async () => {
  state.allowAll = false;
  state.list.mockResolvedValue({
    data: {
      data: [
        {
          id: 30,
          text: ' ',
          attachment: [{ id: 1, title: 'План.pdf', url: '/files/one' }],
        },
      ],
    },
  });
  render(<ProcessDiscussionBlock processId="20" />);
  const file = await screen.findByRole('button', { name: 'План.pdf' });
  expect(screen.queryByRole('button', { name: /Действия с файлом/ })).toBeNull();
  expect(screen.getByRole('button', { name: 'Действия с сообщением' })).toBeVisible();
  fireEvent.contextMenu(file);
  await screen.findByText('Скачать');
  await waitFor(() => expect(screen.getByText('Открыть в новой вкладке')).toBeVisible());
  expect(screen.queryByText('Переслать')).toBeNull();
  expect(screen.queryByText('Удалить')).toBeNull();
});

it('правый клик на одном из нескольких файлов не вызывает одновременно меню сообщения', async () => {
  state.list.mockResolvedValue({
    data: {
      data: [
        {
          id: 31,
          text: 'Документы',
          attachment: [
            { id: 1, title: 'Акт.pdf', url: '/files/one' },
            { id: 2, title: 'Договор.pdf', url: '/files/two' },
          ],
        },
      ],
    },
  });
  render(<ProcessDiscussionBlock processId="20" />);
  const file = await screen.findByRole('button', { name: 'Договор.pdf' });
  expect(screen.getAllByRole('button', { name: /Действия с файлом/ })).toHaveLength(2);
  expect(screen.getByRole('button', { name: 'Действия с сообщением' })).toBeVisible();
  fireEvent.contextMenu(file);
  await screen.findByText('Скачать');
  expect(screen.queryByText('Удалить')).toBeNull();
  expect(screen.getAllByRole('menu')).toHaveLength(1);
});

function showSelection() {
  const dialog = vi.fn(({ onClose, onSent }: { onClose(): void; onSent(): void; sources: unknown[] }) => (
    <>
      <button onClick={onClose}>Назад</button>
      <button
        onClick={() => {
          onSent();
          onClose();
        }}
      >
        Отправить
      </button>
    </>
  ));
  state.getComponent.mockImplementation((name: string) => (name === 'SendFileLinksDialog' ? dialog : undefined));
  state.list.mockResolvedValue({
    data: {
      data: [
        { id: 16, createdAt: '2026-12-15', attachment: [{ id: 7, title: 'Акт.pdf', url: '/files/7' }] },
        { id: 15, createdAt: '2026-12-14', text: 'Сверьте номер' },
      ],
      meta: { count: 2 },
    },
  });
  render(<ProcessDiscussionBlock processId="20" />);
  return dialog;
}

it('предлагает одну команду пересылки для файла без текста', async () => {
  const dialog = showSelection();
  fireEvent.contextMenu(await screen.findByText('Акт.pdf'));
  const menu = within(await screen.findByRole('menu'));
  expect(menu.queryByText(/ссылк/i)).toBeNull();
  fireEvent.click(menu.getByText('Переслать'));
  await screen.findByText('Назад');
  expect(dialog.mock.calls[0][0].sources).toEqual([{ kind: 'shipment', ownerId: '20', id: '16' }]);
});

it('закрывает пересылку после удаления одного из сообщений и сохраняет остальной выбор', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  showSelection();
  fireEvent.contextMenu(await screen.findByText('Акт.pdf'));
  fireEvent.click(await screen.findByText('Выбрать'));
  fireEvent.click(screen.getByText('Сверьте номер'));
  fireEvent.click(screen.getByRole('button', { name: 'Переслать' }));
  await screen.findByText('Назад');
  await act(async () => vi.advanceTimersByTimeAsync(15000));
  expect(screen.getByText('Назад')).toBeVisible();
  state.list.mockResolvedValue({
    data: { data: [{ id: 15, createdAt: '2026-12-14', text: 'Сверьте номер' }], meta: { count: 1 } },
  });
  await act(async () => vi.advanceTimersByTimeAsync(15000));
  expect(screen.queryByText('Назад')).toBeNull();
  expect(screen.getByText('Выбрано: 1')).toBeVisible();
});

it('закрывает пересылку отдельного файла, если после обновления осталась только другая часть сообщения', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  showSelection();
  const first = { id: 7, title: 'Акт.pdf', url: '/files/7' };
  const second = { id: 8, title: 'План.pdf', url: '/files/8' };
  const message = { id: 16, text: 'Документы', attachment: [first, second] };
  state.list.mockResolvedValue({ data: { data: [message], meta: { count: 1 } } });
  await act(async () => vi.advanceTimersByTimeAsync(15000));
  fireEvent.contextMenu(await screen.findByText('План.pdf'));
  fireEvent.click(await screen.findByText('Переслать'));
  await screen.findByText('Назад');
  state.list.mockResolvedValue({ data: { data: [{ ...message, attachment: [first] }], meta: { count: 1 } } });
  await act(async () => vi.advanceTimersByTimeAsync(15000));
  expect(screen.queryByText('Назад')).toBeNull();
  expect(screen.getByText('Акт.pdf')).toBeVisible();
});

it('выбирает файлы и текст в порядке ленты, сохраняет выбор при отмене и черновик после отправки', async () => {
  const open = vi.fn();
  vi.stubGlobal('open', open);
  const dialog = showSelection();
  const file = await screen.findByText('Акт.pdf');
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Черновик' } });
  fireEvent.contextMenu(file);
  fireEvent.click(await screen.findByText('Выбрать'));
  await screen.findByText('Выбрано: 1');
  fireEvent.click(screen.getByText('Сверьте номер'));
  await screen.findByText('Выбрано: 2');
  fireEvent.click(screen.getByText('Акт.pdf'));
  await screen.findByText('Выбрано: 1');
  fireEvent.click(screen.getByText('Акт.pdf'));
  expect(open).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Переслать' }));
  fireEvent.click(await screen.findByText('Назад'));
  expect(dialog.mock.calls[0][0].sources).toEqual(['15', '16'].map((id) => ({ kind: 'shipment', ownerId: '20', id })));
  expect(screen.getByText('Выбрано: 2')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Переслать' }));
  fireEvent.click(await screen.findByText('Отправить'));
  expect(screen.getByRole('textbox')).toHaveValue('Черновик');
  expect(screen.queryByText('Выбрано: 2')).toBeNull();
});

it.each(['клик', 'меню'])('открывает файл обсуждения через %s в отдельной вкладке', async (mode) => {
  const tab = Object.assign(new EventTarget(), {
    opener: window as Window | null,
    document: document.implementation.createHTMLDocument(),
    close: vi.fn(),
  });
  const open = vi.fn().mockReturnValue(tab);
  vi.stubGlobal('open', open);
  const request = vi.fn().mockImplementation(() => new Promise(() => {}));
  vi.stubGlobal('fetch', request);
  showSelection();
  const file = await screen.findByRole('button', { name: 'Акт.pdf' });
  if (mode === 'меню') {
    fireEvent.contextMenu(file);
    fireEvent.click(await screen.findByText('Открыть в новой вкладке'));
  } else fireEvent.click(file);
  expect(open).toHaveBeenCalledWith('about:blank', '_blank');
  expect(tab.document.title).toBe('Акт.pdf');
  expect(screen.queryByRole('dialog')).toBeNull();
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith(
      window.location.origin + '/files/7',
      expect.objectContaining({ mode: 'same-origin' }),
    ),
  );
  act(() => {
    tab.dispatchEvent(new Event('pagehide'));
  });
  expect(request.mock.calls[0][1].signal.aborted).toBe(true);
});
