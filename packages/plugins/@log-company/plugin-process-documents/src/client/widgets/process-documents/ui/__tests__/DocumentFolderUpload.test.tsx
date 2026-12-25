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
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DocumentCatalogContext } from '../DocumentCatalogContext';
import { ScopedDocuments } from '../ScopedDocuments';
import { DocumentsList, FormDocumentListContext } from '../DocumentsList';

const client = vi.hoisted(() => ({ request: vi.fn(), app: { eventBus: new EventTarget() } }));
vi.mock('@nocobase/client', () => ({ Plugin: class {}, useAPIClient: () => client, css: () => '' }));
const scope = { companyId: '17', companyArea: 'company' as const };
const folder = { id: '35', title: 'Отчёты' };
const permissions = { canWrite: true, canDelete: true, canRename: true };
const list = { breadcrumbs: [], folders: [folder], files: [], permissions };
const request = client.request;

function renderCompany(downloadFolder?: (...keys: string[]) => void) {
  render(
    <DocumentCatalogContext.Provider value={{ path: ['Компания'], manageAccess: false, downloadFolder }}>
      <ScopedDocuments requestScope={scope} showRequestFolders />
    </DocumentCatalogContext.Provider>,
  );
}

function pick(...paths: string[]) {
  const inputs = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(function (this: HTMLInputElement) {
    const files = paths.map((path) => {
      const file = new File(['abc'], path.split('/').at(-1) ?? '');
      Object.defineProperty(file, 'webkitRelativePath', { value: path.includes('/') ? path : '' });
      return file;
    });
    fireEvent.change(this, { target: { files } });
  });
  return inputs;
}

function uploads() {
  return request.mock.calls
    .filter(([config]) => config.url === 'processDocuments:uploadFiles')
    .map(([config]) => config.data as FormData);
}

describe('Загрузка в папки файлового менеджера', () => {
  beforeEach(() => {
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: (query: string) => ({ matches: false, media: query, addListener: vi.fn(), removeListener: vi.fn() }),
    });
    request.mockReset().mockResolvedValue({ data: list });
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    [{ shipmentId: '51' }, ['shipment:51']],
    [{ runId: '17', companyId: '25' }, ['run:17:25']],
    [{ cargoOrderId: '47' }, ['cargoOrder:47']],
    [{ companyId: '20', companyArea: 'permits' }, ['company:20', 'permits:20']],
    [{ companyId: '20', companyArea: 'contract:8' }, ['agreements:20:8']],
    [{ companyId: '20' }, ['corporate:20']],
  ] as const)('скачивает папку из самостоятельного блока %j', async (requestScope, base) => {
    request.mockImplementation(async ({ url }) => ({
      data:
        url === 'processDocuments:archiveContents'
          ? {
              filename: 'Отчёты.zip',
              root: { id: 'r', kind: 'folder', children: [], empty: true, canDownload: false, title: folder.title },
            }
          : list,
    }));
    render(<ScopedDocuments requestScope={requestScope} readOnly />);
    fireEvent.contextMenu(await screen.findByText(folder.title));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Скачать' }));
    await screen.findByText('Отчёты.zip');
    expect(request).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'processDocuments:archiveContents',
        data: { path: [...base, 'folder:35'] },
      }),
    );
  });

  it('восстанавливает скрытых родителей блока, который начинается внутри компании', async () => {
    const parents = [
      { id: '18', title: 'По запросу' },
      { id: '37', title: 'Учредительные документы' },
    ];
    request.mockImplementation(async ({ url }) => ({
      data:
        url === 'processDocuments:archiveContents'
          ? {
              filename: 'Отчёты.zip',
              root: { id: 'r', kind: 'folder', children: [], empty: true, canDownload: false, title: folder.title },
            }
          : { ...list, currentFolder: parents[1], breadcrumbs: parents },
    }));
    render(<ScopedDocuments requestScope={scope} rootFolderId="37" readOnly />);
    fireEvent.contextMenu(await screen.findByText(folder.title));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Скачать' }));
    await screen.findByText('Отчёты.zip');
    expect(request).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'processDocuments:archiveContents',
        data: { path: ['company:17', 'folder:18', 'folder:37', 'folder:35'] },
      }),
    );
  });

  it('передаёт в скачивание идентификаторы всех родителей вложенной папки', async () => {
    const download = vi.fn();
    request.mockImplementation(async ({ data }) => ({
      data:
        data.folderId === folder.id
          ? { ...list, breadcrumbs: [folder], currentFolder: folder, folders: [{ id: '95', title: 'Февраль' }] }
          : list,
    }));
    renderCompany(download);
    fireEvent.click(await screen.findByText(folder.title));
    fireEvent.contextMenu(await screen.findByText('Февраль'));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Скачать' }));
    expect(download).toHaveBeenCalledWith('folder:35', 'folder:95');
  });

  it('передаёт полный путь виртуальной папки без создания папок на диске', async () => {
    const download = vi.fn();
    request.mockResolvedValue({ data: { ...list, emptyRequestFolders: ['По запросу'] } });
    renderCompany(download);
    fireEvent.click(await screen.findByText('По запросу'));
    fireEvent.click(await screen.findByRole('button', { name: 'Действия: Учредительные документы' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Скачать' }));
    expect(download).toHaveBeenCalledWith('virtual:requests', 'virtual:corporate');
    expect(request.mock.calls.every(([config]) => config.url === 'processDocuments:list')).toBe(true);
  });

  it.each(['ПКМ', '⋯'])(
    'отправляет папку с вложениями только в выбранную строку после подтверждения через %s',
    async (trigger) => {
      const picker = pick('Месяц/Январь/Акт.pdf', 'Месяц/Опись.xlsx');
      renderCompany();
      const row = await screen.findByText(folder.title);
      if (trigger === 'ПКМ') fireEvent.contextMenu(row);
      else fireEvent.click(screen.getByRole('button', { name: 'Действия: Отчёты' }));
      fireEvent.click(await screen.findByRole('menuitem', { name: 'Загрузить папку' }));
      expect(picker.mock.instances[0]).toHaveAttribute('webkitdirectory');
      const dialog = within(await screen.findByRole('dialog', { name: 'Загрузка папки' }));
      expect(dialog.getByText('Компания / Отчёты')).toBeInTheDocument();
      expect(dialog.getByText('Январь')).toBeInTheDocument();
      expect(dialog.getByText('Акт.pdf')).toBeInTheDocument();
      expect(dialog.getByRole('status')).toHaveTextContent('2 файла · 6 Б');
      expect(uploads()).toHaveLength(0);
      fireEvent.click(dialog.getByRole('button', { name: 'Загрузить папку' }));
      await waitFor(() => expect(uploads()).toHaveLength(1));
      expect(uploads()[0].get('folderId')).toEqual(folder.id);
      expect(uploads()[0].get('companyId')).toEqual(scope.companyId);
      expect(JSON.parse(String(uploads()[0].get('filePaths')))).toEqual(['Месяц/Январь/Акт.pdf', 'Месяц/Опись.xlsx']);
    },
  );

  it('проверяет конфликт имени из меню загрузки и ничего не сохраняет при отмене', async () => {
    pick('отчёты/Скан.pdf');
    renderCompany();
    fireEvent.click(await screen.findByRole('button', { name: 'Загрузить' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Папку целиком' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Загрузка папки' }));
    expect(dialog.getByText(/Такая папка уже есть/)).toBeInTheDocument();
    expect(dialog.getByRole('button', { name: 'Загрузить папку' })).toBeDisabled();
    fireEvent.click(dialog.getByRole('button', { name: 'Отмена' }));
    expect(uploads()).toHaveLength(0);
  });

  it('на свободном месте загружает файлы в текущую папку без выбора корня', async () => {
    const picker = pick('Акт.pdf', 'Счёт.pdf');
    renderCompany();
    await screen.findByText(folder.title);
    fireEvent.contextMenu(screen.getByRole('group', { name: 'Содержимое папки' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Загрузить файлы' }));
    expect(picker.mock.instances[0]).not.toHaveAttribute('webkitdirectory');
    await waitFor(() => expect(uploads()).toHaveLength(1));
    expect(uploads()[0].get('folderId')).toBeNull();
    expect(uploads()[0].getAll('files')).toHaveLength(2);
  });

  it('сохраняет выбор после ошибки и позволяет повторить загрузку', async () => {
    let failed = false;
    request.mockImplementation(async ({ url }) => {
      if (url === 'processDocuments:uploadFiles' && !failed) {
        failed = true;
        throw new Error('Временная ошибка загрузки');
      }
      return { data: list };
    });
    pick('Сканы/Акт.pdf');
    renderCompany();
    fireEvent.click(await screen.findByRole('button', { name: 'Загрузить' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Папку целиком' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Загрузка папки' }));
    const submit = dialog.getByRole('button', { name: 'Загрузить папку' });
    fireEvent.click(submit);
    await screen.findByText('Временная ошибка загрузки');
    expect(dialog.getByText('Акт.pdf')).toBeInTheDocument();
    fireEvent.click(submit);
    await waitFor(() => expect(uploads()).toHaveLength(2));
    expect(uploads()[0].get('filePaths')).toBe(uploads()[1].get('filePaths'));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Загрузка папки' })).toBeNull());
  });

  it('передаёт вложенные пути в черновик текущей формы без немедленной записи', async () => {
    const stage = vi.fn();
    pick('Входящие/Договор.pdf');
    render(
      <FormDocumentListContext.Provider
        value={{
          controls: () => null,
          files: [],
          uploadTo: (folderId) => ({
            upload: async (select) => {
              stage(
                folderId,
                (await select()).files.map((item) => item.name),
              );
            },
          }),
        }}
      >
        <ScopedDocuments requestScope={{ shipmentId: '27' }} allowUpload={false} />
      </FormDocumentListContext.Provider>,
    );
    fireEvent.contextMenu(await screen.findByText(folder.title));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Загрузить папку' }));
    await waitFor(() => expect(stage).toHaveBeenCalledWith(folder.id, ['Входящие/Договор.pdf']));
    expect(uploads()).toHaveLength(0);
  });

  it('создаёт подпапку внутри виртуальной «По запросу» по её новому ID', async () => {
    request.mockImplementation(async ({ url, data }) => {
      if (url === 'processDocuments:createFolder') return { data: { id: '72', title: data.title } };
      return { data: { ...list, emptyRequestFolders: ['По запросу'], virtualFolderWrite: { 'По запросу': true } } };
    });
    renderCompany();
    fireEvent.contextMenu(await screen.findByText('По запросу'));
    const menu = within(await screen.findByRole('menu'));
    expect(menu.queryByText('Удалить')).toBeNull();
    expect(menu.queryByText('Переименовать')).toBeNull();
    fireEvent.click(menu.getByText('Создать папку'));
    const dialog = within(await screen.findByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('Название папки'), { target: { value: 'Оригиналы' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Создать' }));
    await waitFor(() =>
      expect(
        request.mock.calls.filter(([c]) => c.url === 'processDocuments:createFolder').map(([c]) => c.data),
      ).toEqual([
        { ...scope, parentFolderId: null, title: 'По запросу' },
        { ...scope, parentFolderId: '72', title: 'Оригиналы' },
      ]),
    );
  });

  it('скрывает действия записи у закрытых папок, включая виртуальные', async () => {
    request.mockResolvedValue({
      data: {
        ...list,
        folders: [{ ...folder, canWrite: false }],
        emptyRequestFolders: ['По запросу'],
        virtualFolderWrite: { 'По запросу': false },
      },
    });
    renderCompany();
    for (const name of [folder.title, 'По запросу']) {
      const row = await screen.findByText(name);
      fireEvent.contextMenu(row);
      const menu = within(await screen.findByRole('menu'));
      expect(menu.queryByText('Загрузить папку')).toBeNull();
      expect(menu.queryByText('Загрузить файлы')).toBeNull();
      expect(menu.queryByText('Создать папку')).toBeNull();
      fireEvent.drop(row, { dataTransfer: { items: [], types: ['Files'], files: [new File(['test'], 'Акт.pdf')] } });
      fireEvent.mouseDown(document.body);
      await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    }
    expect(uploads()).toHaveLength(0);
  });

  it('загружает по правам дополнительных соглашений без записи в корень контракта', async () => {
    pick('Приложение.pdf');
    const changed = vi.fn();
    client.app.eventBus.addEventListener('log-company:contract:12:17:documents:changed', changed, { once: true });
    render(
      <DocumentsList
        files={[]}
        extraFolders={[
          {
            id: 'agreements',
            title: 'Доп. соглашение',
            open: vi.fn(),
            uploadScope: { companyId: '17', companyArea: 'contract:12' },
          },
        ]}
      />,
    );
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith(
        expect.objectContaining({
          url: 'processDocuments:list',
          data: { companyId: '17', companyArea: 'contract:12', folderId: null },
        }),
      ),
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Действия: Доп. соглашение' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Загрузить файлы' }));
    await waitFor(() => expect(uploads()).toHaveLength(1));
    await waitFor(() => expect(changed).toHaveBeenCalledOnce());
    expect(uploads()[0].get('companyArea')).toBe('contract:12');
    expect(uploads()[0].get('companyId')).toBe('17');
    expect(uploads()[0].get('folderId')).toBeNull();
  });
});
