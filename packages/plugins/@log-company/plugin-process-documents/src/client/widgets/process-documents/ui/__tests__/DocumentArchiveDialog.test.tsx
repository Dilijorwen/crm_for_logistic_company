/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

// @vitest-environment jsdom
import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { DocumentArchiveDialog } from '../DocumentArchiveDialog';
import { documentActions, downloadDocument } from '../DocumentPreviewDialog';
import { DocumentArchiveApi } from '../../../../entities/process-document';
import type { APIClient } from '@nocobase/client';
import { afterEach } from 'vitest';

const client = vi.hoisted(() => ({ request: vi.fn(), axios: { getUri: ({ url }: { url: string }) => '/api/' + url } }));
vi.mock('@nocobase/client', () => ({ Plugin: class {}, css: () => '', useAPIClient: () => client }));
const native = vi.fn();
const ticket = 'x'.repeat(43);
const exchange = { data: { data: { ticket } } };
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.querySelectorAll('iframe').forEach((frame) => frame.remove());
});

const path = ['company:22'];
const pdf = { kind: 'file', title: 'Документ.pdf', id: 'pdf', size: 23, canDownload: true };
const folder = {
  kind: 'folder',
  title: 'ВЭД',
  id: 'a',
  canDownload: true,
  children: [pdf, { ...pdf, title: 'Скан.jpg', id: 'scan' }, { ...pdf, id: 'secret', canDownload: false }],
};
const root = {
  kind: 'folder',
  title: 'Компания',
  id: 'root',
  canDownload: true,
  children: [
    folder,
    { ...folder, title: 'Закрытая', id: 'no', canDownload: false, children: [] },
    { ...pdf, title: 'Акт.pdf', id: 'act' },
  ],
};
const contents = { data: { data: { root, filename: 'Компания.zip' } } };
const submit = () => screen.getByRole('button', { name: 'Скачать' });

function treeRow(label: HTMLElement) {
  const row = label.closest('.ant-tree-treenode');
  if (!row) throw new Error(`Не найдена строка архива «${label.textContent}»`);
  return row;
}

function clickTreeControl(row: Element, control: 'switcher' | 'checkbox') {
  const button = row.querySelector('.ant-tree-' + control);
  if (!button) throw new Error(`В строке архива отсутствует элемент ${control}`);
  fireEvent.click(button);
}

beforeEach(() => {
  vi.clearAllMocks();
  client.request.mockReset();
  vi.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(function (this: HTMLFormElement) {
    native(this.method, this.action, new FormData(this).get('ticket'), this.target);
  });
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: (query: string) => ({ matches: false, media: query, addListener: vi.fn(), removeListener: vi.fn() }),
  });
});

it('выбирает только доступные файлы и скачивает выбранную часть архива', async () => {
  client.request.mockResolvedValueOnce(contents).mockResolvedValueOnce(exchange);
  const close = vi.fn();
  render(<DocumentArchiveDialog path={path} close={close} />);
  await waitFor(() => expect(screen.getByText('Доступно 2 из 3')).toBeVisible());
  expect(screen.getByText('Нет права на скачивание')).toBeVisible();
  expect(screen.getByText(/69 Б до сжатия/)).toBeVisible();
  expect(client.request).toHaveBeenCalledTimes(1);
  const all = screen.getByRole('checkbox', { name: 'Все доступные файлы' });
  fireEvent.click(all);
  expect(submit()).toBeDisabled();
  fireEvent.click(all);
  const row = treeRow(screen.getByText('ВЭД'));
  clickTreeControl(row, 'switcher');
  const child = treeRow(await screen.findByText('Скан.jpg'));
  clickTreeControl(child, 'checkbox');
  expect(await screen.findByText(/46 Б до сжатия/)).toBeVisible();
  expect(row.querySelector('.ant-tree-checkbox-indeterminate')).toBeTruthy();
  fireEvent.click(submit());
  await waitFor(() =>
    expect(native).toHaveBeenCalledWith(
      'post',
      location.origin + '/api/processDocuments:downloadArchive',
      ticket,
      expect.stringMatching(/^archive-/),
    ),
  );
  expect(client.request).toHaveBeenCalledTimes(2);
  expect(client.request).toHaveBeenLastCalledWith(
    expect.objectContaining({
      url: 'processDocuments:prepareArchive',
      data: { path, selected: ['root'], excluded: ['scan'], rootId: 'root' },
    }),
  );
  expect(client.request.mock.calls[1][0].responseType).toBeUndefined();
  expect(close).toHaveBeenCalledOnce();
});

it('отличает пустой виртуальный раздел от отказа в доступе', async () => {
  const empty = { ...root, canDownload: false, empty: true, children: [] };
  client.request.mockResolvedValueOnce({ data: { root: empty, filename: 'Папка.zip' } });
  render(<DocumentArchiveDialog path={path} close={vi.fn()} />);
  expect(await screen.findByText('Пустая папка')).toBeInTheDocument();
  expect(screen.queryByText('Нет права на скачивание')).toBeNull();
  expect(submit()).toBeDisabled();
});

it('отменяет запрос при закрытии окна и не скачивает ответ после отмены', async () => {
  client.request.mockResolvedValueOnce(contents).mockImplementationOnce(() => new Promise(() => {}));
  const { unmount } = render(<DocumentArchiveDialog path={path} close={vi.fn()} />);
  await screen.findByText('Компания.zip');
  fireEvent.click(submit());
  const signal = client.request.mock.calls[1][0].signal;
  unmount();
  expect(signal.aborted).toBe(true);
  expect(native).not.toHaveBeenCalled();
});

it('предлагает обновить список после ошибки и не сохраняет JSON под видом архива', async () => {
  client.request
    .mockRejectedValueOnce(new Error('Ошибка доступа'))
    .mockResolvedValueOnce(contents)
    .mockResolvedValueOnce({ data: new Blob(['{}'], { type: 'application/json' }) });
  render(<DocumentArchiveDialog path={path} close={vi.fn()} />);
  fireEvent.click(await screen.findByText('Обновить'));
  await screen.findByText('Компания.zip');
  fireEvent.click(submit());
  expect(await screen.findByText(/Сервер не подтвердил скачивание/)).toBeVisible();
  expect(native).not.toHaveBeenCalled();
});

it('выбирает 20 ГБ одной отметкой и сохраняет исключения при подгрузке', async () => {
  const snapshot = 's'.repeat(43);
  const size = 10 * 1024 ** 3;
  const first = {
    ...root,
    children: [{ ...pdf, size }],
    next: 1,
    totals: { available: 2, files: 2, bytes: 2 * size, unknownSizes: 0, blocked: 0 },
  };
  const second = { ...first, next: undefined, children: [{ ...pdf, id: 'b', title: 'Второй.pdf', size }] };
  client.request
    .mockResolvedValueOnce({ data: { root: first, filename: '20.zip', snapshot } })
    .mockResolvedValueOnce({ data: { root: second, filename: '20.zip' } })
    .mockResolvedValueOnce(exchange);
  render(<DocumentArchiveDialog path={path} close={vi.fn()} />);
  expect(await screen.findByText(/20.0 ГБ до сжатия/)).toBeInTheDocument();
  expect(submit()).toBeEnabled();
  clickTreeControl(treeRow(screen.getByText('Документ.pdf')), 'checkbox');
  fireEvent.click(screen.getByText('Показать ещё'));
  expect(await screen.findByText('Второй.pdf')).toBeInTheDocument();
  expect(screen.getByText(/10.0 ГБ до сжатия/)).toBeInTheDocument();
  expect(client.request.mock.calls[1][0].data).toEqual({ path, offset: 1, snapshot });
  fireEvent.click(submit());
  await waitFor(() => expect(native).toHaveBeenCalledOnce());
  expect(client.request.mock.calls[2][0].data).toEqual({
    path,
    selected: ['root'],
    excluded: ['pdf'],
    rootId: 'root',
    snapshot,
  });
});

it('получает вложенную страницу по ключу папки и отменяет выбор всей ветки', async () => {
  const lazy = {
    ...folder,
    folderKey: 'folder:8',
    next: 0,
    children: [],
    totals: { available: 1, files: 1, bytes: 23, unknownSizes: 0, blocked: 0 },
  };
  const branch = { ...lazy, next: undefined, children: [pdf] };
  client.request
    .mockResolvedValueOnce({ data: { root: { ...root, children: [lazy] }, filename: 'Папка.zip' } })
    .mockResolvedValueOnce({ data: { root: branch, filename: 'Папка.zip' } });
  render(<DocumentArchiveDialog path={path} close={vi.fn()} />);
  const row = treeRow(await screen.findByText('ВЭД'));
  clickTreeControl(row, 'switcher');
  expect(await screen.findByText('Документ.pdf')).toBeInTheDocument();
  expect(client.request.mock.calls[1][0].data).toEqual({ path: [...path, 'folder:8'], offset: 0 });
  clickTreeControl(row, 'checkbox');
  expect(submit()).toBeDisabled();
});

it('не считает пустые и недоступные папки выбранными документами', async () => {
  const children = [
    { ...folder, children: [], canDownload: false, empty: true },
    { ...pdf, unavailable: true, canDownload: false },
  ];
  client.request.mockResolvedValueOnce({ data: { root: { ...root, children, unavailable: true }, filename: 'А.zip' } });
  render(<DocumentArchiveDialog path={path} close={vi.fn()} />);
  await waitFor(() => expect(screen.getByText('Недоступно в хранилище')).toBeVisible());
  expect(screen.getByText('Часть содержимого папки недоступна в хранилище.')).toBeVisible();
  expect(screen.getByText('Пустая папка')).toBeVisible();
  expect(screen.getByText('0 из 0')).toBeVisible();
  expect(submit()).toBeDisabled();
});

it('оставляет форму при долгой подготовке, один раз сообщает о пропущенных файлах и освобождает фрейм', async () => {
  vi.useFakeTimers();
  const api = new DocumentArchiveApi(client as unknown as APIClient);
  const failed = vi.fn();
  const warning = vi.fn();
  const result = { status: 'pending', skipped: 0 };
  client.request.mockResolvedValueOnce(exchange).mockResolvedValue({ data: { data: result } });
  await api.download({ path, selected: ['root'] }, new AbortController().signal, failed, warning);
  await vi.advanceTimersByTimeAsync(610000);
  expect(document.querySelector('iframe')).toBeTruthy();
  expect(client.request).toHaveBeenLastCalledWith(
    expect.objectContaining({
      url: 'processDocuments:downloadStatus',
      method: 'post',
      data: { ticket },
    }),
  );
  result.status = 'started';
  await vi.advanceTimersByTimeAsync(3000);
  result.status = 'done';
  result.skipped = 3;
  await vi.advanceTimersByTimeAsync(40000);
  expect(failed).not.toHaveBeenCalled();
  expect(warning).toHaveBeenCalledOnce();
  expect(warning).toHaveBeenCalledWith(expect.stringContaining('3'));
  expect(document.querySelector('iframe')).toBeNull();
});

it('после потери статуса предупреждает один раз и освобождает фрейм после ожидания заголовков', async () => {
  vi.useFakeTimers();
  const failed = vi.fn();
  const warning = vi.fn();
  client.request.mockResolvedValueOnce(exchange).mockRejectedValue(new Error('offline'));
  const api = new DocumentArchiveApi(client as unknown as APIClient);
  await api.download({ path, selected: ['root'] }, new AbortController().signal, failed, warning);
  await vi.advanceTimersByTimeAsync(12000);
  expect(warning).toHaveBeenCalledOnce();
  expect(document.querySelector('iframe')).toBeTruthy();
  await vi.advanceTimersByTimeAsync(15 * 60 * 1000);
  expect(document.querySelector('iframe')).toBeNull();
  expect(client.request).toHaveBeenCalledTimes(4);
  expect(failed).not.toHaveBeenCalled();
});

it('после отказа сервера завершает ожидание и не дублирует ошибку при событии от формы', async () => {
  vi.useFakeTimers();
  const failed = vi.fn();
  client.request
    .mockResolvedValueOnce(exchange)
    .mockResolvedValueOnce({ data: { data: { status: 'failed', message: 'Доступ закрыт' } } });
  await new DocumentArchiveApi(client as unknown as APIClient).downloadFile(
    { source: 'document', documentId: '42' },
    failed,
  );
  const frame = document.querySelector('iframe');
  await vi.advanceTimersByTimeAsync(2000);
  frame?.dispatchEvent(new Event('load'));
  expect(failed).toHaveBeenCalledTimes(1);
  expect(failed).toHaveBeenCalledWith('Доступ закрыт');
  expect(document.querySelector('iframe')).toBeNull();
});

it.each([
  [
    { documentId: '7', draftToken: 'temp' },
    { source: 'document', documentId: '7', draftToken: 'temp' },
  ],
  [
    { collection: 'contracts', companyId: '2', recordId: '12', attachmentId: '7' },
    { source: 'contract', companyId: '2', contractId: '12', attachmentId: '7' },
  ],
  [
    { collection: 'permit_documents', companyId: '2', recordId: '12', attachmentId: '7' },
    { source: 'permit', companyId: '2', permitId: '12', attachmentId: '7' },
  ],
  [
    { collection: 'permit_documents', recordId: '12', attachmentId: '7' },
    { source: 'attachment', collection: 'permit_documents', recordId: '12', attachmentId: '7' },
  ],
] as const)('скачивает %j через нативную форму без чтения Blob', async (source, expected) => {
  client.request.mockResolvedValueOnce(exchange);
  const load = vi.fn();
  await downloadDocument({
    name: 'Архив.zip',
    load,
    ...documentActions(client as unknown as APIClient, { canDownload: true }, source),
  });
  expect(load).not.toHaveBeenCalled();
  expect(client.request).toHaveBeenCalledWith(
    expect.objectContaining({ url: 'processDocuments:prepareDownload', data: expected }),
  );
  expect(native).toHaveBeenCalledOnce();
});
