/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

// @vitest-environment jsdom

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';
import { ConfigProvider, theme } from 'antd';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ScopedDocuments } from '../ScopedDocuments';
import { CompanyFilesBlock } from '../CompanyFilesBlock';
import { DocumentCatalogContext } from '../DocumentCatalogContext';
import { DocumentSectionAccessDialog } from '../DocumentSectionAccessDialog';
import { ProcessDocumentsApi } from '../../../../entities/process-document';
import type { DocumentAccessRule } from '../../../../../contracts/processDocuments';

const { request, list } = vi.hoisted(() => ({ request: vi.fn(), list: vi.fn() }));
const client = { request, resource: () => ({ list }) };

vi.mock('@nocobase/client', () => ({ useAPIClient: () => client, css: () => '' }));

const scope = { companyId: '10', runId: '87' };
const folder = { id: '55', title: 'Декларантам', grants: null };

describe('Доступ к открытой папке', () => {
  beforeEach(() => {
    request.mockReset();
    list.mockResolvedValue({ data: { data: [{ name: 'declarant', title: 'Декларанты' }] } });
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: (query: string) => ({ matches: false, media: query, addListener: vi.fn(), removeListener: vi.fn() }),
    });
  });

  function loadDocuments(canManageAccess: boolean, canWrite = true) {
    request.mockImplementation(async ({ url, data }) => {
      if (url === 'processDocuments:setFolderAccess') return { data: true };
      if (url === 'processDocuments:getFolderConstraints') return { data: { constraints: [] } };
      const inFolder = data.folderId === folder.id;
      return {
        data: {
          currentFolder: inFolder ? folder : null,
          breadcrumbs: inFolder ? [{ id: folder.id, title: folder.title }] : [],
          folders: inFolder ? [] : [folder],
          files: [],
          permissions: { canWrite, canDelete: true, canManageAccess },
        },
      };
    });
  }

  function renderCatalog(readOnly = false) {
    return render(
      <DocumentCatalogContext.Provider
        value={{
          path: ['Компании', 'Агробизнес', 'ВЭД', 'Рейс №87'],
          manageAccess: true,
          onCompanyFolderLocationChange: vi.fn(),
        }}
      >
        <ScopedDocuments requestScope={scope} readOnly={readOnly} />
      </DocumentCatalogContext.Provider>,
    );
  }

  it.each([{ files: [] }, { files: [{ id: '90', title: 'Скан из корня.pdf' }] }])(
    'показывает папки и файлы из корня разрешительных документов в одном списке ($files)',
    async ({ files }) => {
      request.mockImplementation(async ({ url }) => {
        if (url === 'processDocuments:sectionPermissions') return { data: { sections: { permits: true } } };
        if (url === 'processDocuments:permitCatalogFolders') {
          return {
            data: {
              folders: [
                { id: 'active', title: 'В работе', children: [] },
                { id: 'archived', title: 'Архив', children: [] },
                { id: 'resumed', title: 'Возобновлённые', children: [] },
              ],
            },
          };
        }
        return { data: { folders: [], files, breadcrumbs: [], permissions: { canWrite: false, canDelete: false } } };
      });
      render(<CompanyFilesBlock root={{ type: 'permits', company: { id: '10', title: 'Агробизнес' } }} />);
      await screen.findByRole('button', { name: 'В работе' });
      if (files.length) await screen.findByRole('button', { name: files[0].title });
      const contents = screen.getByRole('region', { name: 'Список документов' });
      expect(within(contents).getByRole('button', { name: 'Архив' })).toBeVisible();
      expect(within(contents).getByRole('button', { name: 'Возобновлённые' })).toBeVisible();
      if (files.length) expect(within(contents).getByRole('button', { name: files[0].title })).toBeVisible();
      else expect(screen.queryByText('Папка пуста')).toBeNull();
    },
  );

  it('показывает права, загрузку и новую папку в одной группе рядом с путём', async () => {
    loadDocuments(true);
    const regular = request.getMockImplementation();
    request.mockImplementation((config) => {
      if (config.url === 'processDocuments:sectionPermissions') {
        return Promise.resolve({ data: { sections: { company: true }, canManageAccess: true } });
      }
      return regular?.(config);
    });
    render(<CompanyFilesBlock root={{ type: 'company', company: { id: '10', title: 'Агробизнес' } }} />);
    const actions = screen.getByRole('group', { name: 'Действия файлового менеджера' });
    expect(await within(actions).findByRole('button', { name: /Права на документы/ })).toBeVisible();
    expect(await within(actions).findByRole('button', { name: /Загрузить/ })).toBeVisible();
    expect(within(actions).getByRole('button', { name: 'Новая папка' })).toBeVisible();
    expect(within(actions).queryByRole('button', { name: 'Действия с текущей папкой' })).toBeNull();
    expect(within(actions).getByRole('textbox', { name: 'Поиск по файлам' })).toBeVisible();
    expect(within(actions).getAllByRole('button')).toHaveLength(3);
    const path = screen.getByRole('navigation', { name: 'Путь к документам' });
    expect(actions.parentElement).toBe(path.parentElement);
    fireEvent.click(screen.getByRole('button', { name: folder.title }));
    await waitFor(() => expect(within(actions).queryByRole('button', { name: /Права на документы/ })).toBeNull());
  });

  it.each([false, true])('показывает общий путь к вложенной папке (пустая ветка %s)', async (virtual) => {
    const requestFolder = { id: '60', title: 'По запросу' };
    const companyDocuments = { id: '61', title: 'Учредительные документы' };
    request.mockImplementation(async ({ url, data }) => {
      if (url === 'processDocuments:catalogList')
        return { data: { data: [{ id: '10', title: 'Агробизнес' }], meta: { total: 1 } } };
      if (url === 'processDocuments:sectionPermissions') return { data: { sections: { company: true } } };
      const breadcrumbs =
        data.folderId === companyDocuments.id
          ? [requestFolder, companyDocuments]
          : data.folderId === requestFolder.id
            ? [requestFolder]
            : [];
      return {
        data: {
          breadcrumbs,
          currentFolder: breadcrumbs.at(-1) ?? null,
          folders: virtual
            ? []
            : !breadcrumbs.length
              ? [requestFolder]
              : breadcrumbs.length === 1
                ? [companyDocuments]
                : [],
          emptyRequestFolders: virtual ? [requestFolder.title] : [],
          files: [],
          permissions: { canWrite: false, canDelete: false },
        },
      };
    });
    render(<CompanyFilesBlock root={{ type: 'catalog' }} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Агробизнес' }));
    fireEvent.click(await screen.findByRole('button', { name: requestFolder.title }));
    fireEvent.click(await screen.findByRole('button', { name: companyDocuments.title }));

    const navigation = screen.getByRole('navigation', { name: 'Путь к документам' });
    const path = within(navigation);
    const currentFolder = () => navigation.querySelector('[aria-current="page"]');
    await waitFor(() => expect(currentFolder()).toHaveTextContent(companyDocuments.title));
    expect(path.getAllByRole('button').map((crumb) => crumb.textContent)).toEqual([
      'Компании',
      'Агробизнес',
      requestFolder.title,
    ]);
    expect(screen.getAllByText('Агробизнес')).toHaveLength(1);
    fireEvent.click(path.getByRole('button', { name: requestFolder.title }));
    await waitFor(() => expect(currentFolder()).toHaveTextContent(requestFolder.title));
    expect(await screen.findByRole('button', { name: companyDocuments.title })).toBeVisible();
    fireEvent.click(path.getByRole('button', { name: 'Агробизнес' }));
    await waitFor(() => expect(currentFolder()).toHaveTextContent('Агробизнес'));
    expect(await screen.findByRole('button', { name: requestFolder.title })).toBeVisible();
  });

  it.each(['ПКМ', '⋯'])('открывает настройки конкретной компании с нулевого уровня через %s', async (trigger) => {
    request.mockImplementation(async ({ url }) => {
      if (url === 'processDocuments:catalogList')
        return { data: { data: [{ id: '10', title: 'Нептун' }], meta: { total: 1 } } };
      if (url === 'processDocuments:sectionPermissions')
        return { data: { sections: { company: true }, canManageAccess: true } };
      if (url === 'processDocuments:list')
        return { data: { folders: [], files: [], breadcrumbs: [], permissions: {} } };
      return { data: { rules: [], inherited: [] } };
    });
    render(<CompanyFilesBlock root={{ type: 'catalog' }} />);
    const row = await screen.findByRole('button', { name: 'Нептун' });
    await screen.findByRole('button', { name: /Права на документы/ });
    if (trigger === 'ПКМ') fireEvent.contextMenu(row);
    else fireEvent.click(screen.getByRole('button', { name: 'Действия: Нептун' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Права папки' }));
    await screen.findByRole('dialog', { name: 'Права на документы · Нептун' });
    expect(request).toHaveBeenCalledWith(
      expect.objectContaining({ url: 'processDocuments:getSectionAccess', data: { companyId: '10', section: 'ved' } }),
    );
  });

  it('открывает права конкретной папки через меню строки', async () => {
    loadDocuments(true);
    renderCatalog(true);
    const row = await screen.findByRole('button', { name: folder.title });
    expect(screen.queryByRole('button', { name: 'Настроить доступ' })).toBeNull();
    fireEvent.contextMenu(row, { clientX: 20, clientY: 40 });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Права папки' }));
    await waitFor(() => expect(screen.getByText('Компании / Агробизнес / ВЭД / Рейс №87 / Декларантам')).toBeVisible());
    expect(screen.queryByRole('button', { name: 'Доступ к папке' })).toBeNull();
  });

  it('показывает пользовательские папки первого уровня в общих и локальных правах', async () => {
    list.mockResolvedValue({ data: { data: [{ name: 'clerk', title: 'Сотрудники' }] } });
    request.mockImplementation(async ({ url }) => ({
      data:
        url === 'processDocuments:listCompanyFolderPatterns'
          ? { folders: [{ id: '60', title: 'Внутренний архив' }] }
          : url === 'processDocuments:getFolderPatternAccess'
            ? {
                key: 'archive',
                ownerLabel: 'во всех компаниях',
                path: ['Внутренний архив'],
                matchCount: 1,
                matches: ['Агробизнес / Внутренний архив'],
                rules: [],
                constraints: [],
              }
            : url === 'processDocuments:list'
              ? {
                  breadcrumbs: [],
                  files: [],
                  folders: [
                    { id: '60', title: 'Внутренний архив' },
                    { id: '61', title: 'По запросу' },
                  ],
                  permissions: { canWrite: true, canDelete: true },
                }
              : url === 'processDocuments:getFolderConstraints'
                ? {
                    constraints: [
                      {
                        type: 'section',
                        section: 'company',
                        title: 'Компания',
                        policies: [
                          { rules: [{ kind: 'role', subject: 'clerk', rights: { read: false } }], inherited: [] },
                        ],
                      },
                    ],
                  }
                : { rules: [], inherited: [] },
    }));
    const api = new ProcessDocumentsApi(client);
    const handlers = { onClose: vi.fn(), onSaved: vi.fn() };
    const { unmount } = render(<DocumentSectionAccessDialog api={api} {...handlers} />);
    await waitFor(() => expect(screen.getByText('По запросу')).toBeVisible());
    expect(await screen.findByText('Совпадений 1 · во всех компаниях')).toBeVisible();
    for (const right of ['Просмотр', 'Переименование', 'Удаление']) {
      const field = screen.getByRole('checkbox', { name: 'Внутренний архив · ' + right });
      expect(field).not.toBeChecked();
      expect(field).toBeDisabled();
    }
    fireEvent.click(screen.getByRole('checkbox', { name: 'Файлы в корне компании · Просмотр' }));
    expect(screen.getByRole('checkbox', { name: 'Внутренний архив · Просмотр' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Внутренний архив · Просмотр' })).toBeEnabled();
    expect(screen.getByRole('checkbox', { name: 'Внутренний архив · Удаление' })).toBeDisabled();
    expect(screen.queryByText('Учредительные документы')).toBeNull();
    expect(screen.queryByText('По запросу / Учредительные документы')).toBeNull();
    expect(request.mock.calls.some(([config]) => config.url === 'processDocuments:list')).toBe(false);
    unmount();
    render(<DocumentSectionAccessDialog api={api} company={{ id: '10', title: 'Агробизнес' }} {...handlers} />);
    await waitFor(() => expect(screen.getByText('Внутренний архив')).toBeVisible());
    expect(screen.getAllByText('По запросу')).toHaveLength(1);
    expect(request).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'processDocuments:list',
        data: { companyId: '10', companyArea: 'company', folderId: null },
      }),
    );
    const read = await screen.findByRole('checkbox', { name: 'Внутренний архив · Просмотр' });
    expect(read).not.toBeChecked();
    expect(read).toBeDisabled();
  });

  it('сохраняет явное разрешение удаления ВЭД для менеджера и показывает его после открытия окна', async () => {
    let rules: DocumentAccessRule[] = [
      { kind: 'role', subject: 'manager', rights: { read: true, write: true, rename: false } },
    ];
    list.mockResolvedValue({ data: { data: [{ name: 'manager', title: 'Менеджер' }] } });
    request.mockImplementation(async ({ url, data }) => {
      if (url === 'processDocuments:listCompanyFolderPatterns') return { data: { folders: [] } };
      if (url === 'processDocuments:setSectionAccess') {
        rules = data.rules;
        return { data: true };
      }
      return { data: { rules, inherited: [] } };
    });

    const api = new ProcessDocumentsApi(client);
    const handlers = { onClose: vi.fn(), onSaved: vi.fn() };
    const { unmount } = render(<DocumentSectionAccessDialog api={api} {...handlers} />);
    const checkbox = await screen.findByRole('checkbox', { name: 'ВЭД · Удаление' });
    expect(checkbox).not.toBeChecked();
    fireEvent.click(checkbox);
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить права' }));
    await waitFor(() => expect(handlers.onSaved).toHaveBeenCalledOnce());
    expect(rules).toEqual([
      { kind: 'role', subject: 'manager', rights: { read: true, write: true, rename: false, delete: true } },
    ]);
    unmount();
    render(<DocumentSectionAccessDialog api={api} {...handlers} />);
    expect(await screen.findByRole('checkbox', { name: 'ВЭД · Удаление' })).toBeChecked();
  });

  it('отправляет вложенный файл и пустую папку перетаскиванием в одном запросе', async () => {
    loadDocuments(false);
    renderCatalog();
    const list = await screen.findByRole('region', { name: 'Список документов' });
    await screen.findByRole('button', { name: folder.title });
    const file = new File(['копия'], 'Акт.txt');
    const fileEntry = { name: file.name, isFile: true, file: (load: (file: File) => void) => load(file) };
    const empty = { name: 'Архив', isDirectory: true, createReader: () => ({ readEntries: (load) => load([]) }) };
    const pages = [[fileEntry, empty], []];
    const directory = {
      name: 'Сканы',
      isDirectory: true,
      createReader: () => ({ readEntries: (load) => load(pages.shift() ?? []) }),
    };
    fireEvent.drop(list, {
      dataTransfer: { types: ['Files'], files: [], items: [{ webkitGetAsEntry: () => directory }] },
    });
    await waitFor(() => {
      const upload = request.mock.calls.find(([config]) => config.url === 'processDocuments:uploadFiles')?.[0];
      expect(JSON.parse(upload?.data.get('filePaths'))).toEqual(['Сканы/Акт.txt']);
      expect(upload?.data.get('emptyFolders')).toBe(JSON.stringify(['Сканы/Архив']));
      expect(upload?.data.get('runId')).toBe('87');
    });
  });

  it('блокирует перетаскивание и скрывает загрузку в каталоге для чтения', async () => {
    loadDocuments(true);
    renderCatalog(true);
    await screen.findByRole('button', { name: folder.title });
    fireEvent.drop(screen.getByRole('region', { name: 'Список документов' }), {
      dataTransfer: { types: ['Files'], files: [new File(['test'], 'Акт.txt')], items: [] },
    });
    expect(screen.queryByRole('button', { name: 'Загрузить' })).toBeNull();
    expect(request.mock.calls.some(([config]) => config.url === 'processDocuments:uploadFiles')).toBe(false);
  });

  it.each([
    { destination: 'list', folderId: null, canWrite: true, foldersOnly: false, accepted: true },
    { destination: 'folder', folderId: folder.id, canWrite: true, foldersOnly: false, accepted: true },
    { destination: 'folder', folderId: folder.id, canWrite: false, foldersOnly: false, accepted: false },
    { destination: 'folder', folderId: folder.id, canWrite: true, foldersOnly: true, accepted: true },
    { destination: 'folder', folderId: folder.id, canWrite: false, foldersOnly: true, accepted: false },
    { destination: 'list', folderId: null, canWrite: true, foldersOnly: true, accepted: false },
  ])(
    'различает сброс в список поставки и на папку ($destination, право $canWrite, только папки $foldersOnly)',
    async ({ destination, folderId, canWrite, foldersOnly, accepted }) => {
      request.mockResolvedValue({
        data: {
          breadcrumbs: [],
          folders: [{ ...folder, canWrite }],
          files: [],
          permissions: { canWrite: true, canDelete: false },
        },
      });
      render(<ScopedDocuments requestScope={{ shipmentId: '38' }} uploadInsideFoldersOnly={foldersOnly} />);
      const row = await screen.findByRole('button', { name: folder.title });
      const target = destination === 'folder' ? row : screen.getByRole('region', { name: 'Список документов' });
      const file = new File(['копия'], 'Акт.txt');
      fireEvent.drop(target, { dataTransfer: { types: ['Files'], files: [file], items: [] } });
      const uploads = () => request.mock.calls.filter(([config]) => config.url === 'processDocuments:uploadFiles');
      if (!accepted) {
        expect(uploads()).toHaveLength(0);
        return;
      }
      await waitFor(() => {
        expect(uploads()).toHaveLength(1);
        expect(uploads()[0][0].data.get('folderId')).toBe(folderId);
        expect(uploads()[0][0].data.get('shipmentId')).toBe('38');
      });
    },
  );

  it.each([
    { type: 'run', canDelete: true, readOnly: false, showsDelete: true },
    { type: 'shipment', canDelete: true, readOnly: false, showsDelete: true },
    { type: 'shipment', canDelete: false, readOnly: false, showsDelete: false },
    { type: 'run', canDelete: true, readOnly: true, showsDelete: true },
    { type: 'shipment', canDelete: false, readOnly: true, showsDelete: false },
  ])(
    'учитывает права удаления в каталоге ВЭД ($type, право $canDelete, просмотр $readOnly)',
    async ({ type, canDelete, readOnly, showsDelete }) => {
      const file = { id: '18', title: 'Инвойс.pdf' };
      let files = [file];
      request.mockImplementation(async ({ url }) => {
        if (url === 'processDocuments:deleteFile') {
          files = [];
          return { data: true };
        }
        return {
          data: {
            breadcrumbs: [],
            folders: [],
            files,
            permissions: { canWrite: type === 'run', canDelete, canRename: true },
          },
        };
      });
      const root =
        type === 'run'
          ? ({ type: 'run', run: { id: '87', title: 'Рейс №87' } } as const)
          : ({ type: 'shipment', shipment: { id: '42', title: 'Поставка №42' } } as const);
      render(<CompanyFilesBlock root={root} readOnly={readOnly} />);

      fireEvent.click(await screen.findByRole('button', { name: 'Действия: Инвойс.pdf' }));
      await screen.findByRole('menuitem', { name: 'Скачать' });
      expect(screen.queryByRole('button', { name: /Загрузить/ })).not.toBeInTheDocument();
      expect(screen.queryByRole('menuitem', { name: 'Переименовать' })).not.toBeInTheDocument();
      if (!showsDelete) {
        expect(screen.queryByRole('menuitem', { name: 'Удалить' })).not.toBeInTheDocument();
        return;
      }

      fireEvent.click(screen.getByRole('menuitem', { name: 'Удалить' }));
      const confirmation = await screen.findByRole('dialog');
      await waitFor(() => expect(within(confirmation).getByText('Удалить файл «Инвойс.pdf»?')).toBeVisible());
      expect(request).not.toHaveBeenCalledWith(expect.objectContaining({ url: 'processDocuments:deleteFile' }));
      fireEvent.click(within(confirmation).getByRole('button', { name: 'Удалить' }));
      await waitFor(() => expect(screen.queryByRole('button', { name: 'Инвойс.pdf' })).not.toBeInTheDocument());
      expect(request).toHaveBeenCalledWith(
        expect.objectContaining({
          url: 'processDocuments:deleteFile',
          data: expect.objectContaining({ documentId: file.id }),
        }),
      );
    },
  );

  it('открывает пустую ветку «По запросу» из папки компании до загрузки файлов', async () => {
    request.mockResolvedValue({
      data: {
        breadcrumbs: [],
        folders: [],
        files: [],
        permissions: { canWrite: false, canDelete: false },
        emptyRequestFolders: ['По запросу'],
      },
    });
    render(<ScopedDocuments requestScope={{ companyId: '10', companyArea: 'company' }} showRequestFolders />);
    fireEvent.click(await screen.findByRole('button', { name: 'По запросу' }));
    expect(screen.getByRole('button', { name: 'Учредительные документы' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Контракт' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Учредительные документы' }));
    expect(screen.getByText('Учредительные документы')).toBeVisible();
    expect(screen.getByText('Папка пуста')).toBeVisible();
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('открывает создание папки с темой текущей формы и отправляет название', async () => {
    loadDocuments(false);
    const background = '#263548';
    render(
      <ConfigProvider theme={{ algorithm: theme.darkAlgorithm, token: { colorBgElevated: background } }}>
        <ScopedDocuments requestScope={scope} />
      </ConfigProvider>,
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Новая папка' }));
    const dialog = await screen.findByRole('dialog');
    const modalContent = dialog.querySelector('.ant-modal-content');
    if (!modalContent) throw new Error('Не найдена панель диалога.');
    expect(getComputedStyle(modalContent).backgroundColor).toBe('rgb(38, 53, 72)');
    fireEvent.change(screen.getByRole('textbox', { name: 'Название папки' }), { target: { value: 'Скан-копии' } });
    fireEvent.click(screen.getByRole('button', { name: 'Создать' }));

    await waitFor(() =>
      expect(request).toHaveBeenCalledWith(
        expect.objectContaining({
          url: 'processDocuments:createFolder',
          data: { ...scope, parentFolderId: null, title: 'Скан-копии' },
        }),
      ),
    );
  });

  it('сохраняет настройки текущей папки из панели действий', async () => {
    loadDocuments(true);
    render(<ScopedDocuments requestScope={scope} />);

    fireEvent.click(await screen.findByRole('button', { name: folder.title }));
    fireEvent.click(await screen.findByRole('button', { name: /Доступ к папке/ }));
    await screen.findByRole('dialog', { name: /Права папки «Декларантам»/ });
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Декларантам · Просмотр' }));
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить права' }));
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith(
        expect.objectContaining({
          url: 'processDocuments:setFolderAccess',
          data: {
            folderId: folder.id,
            grants: { rules: [{ kind: 'role', subject: 'declarant', rights: { read: false, write: false } }] },
            expectedGrants: null,
          },
        }),
      ),
    );
  });

  it('объясняет запрет на загрузку, если просмотр документов ВЭД разрешён', async () => {
    loadDocuments(false, false);
    render(<ScopedDocuments requestScope={scope} />);
    await screen.findByText('У вас нет права загружать документы в разделе ВЭД.');
    expect(screen.getByRole('button', { name: /Загрузить/ })).toBeDisabled();
  });

  it.each([
    [folder.title, false],
    ['Доступная папка', true],
  ] as const)('учитывает запрет удаления в меню папки %s', async (title, allowed) => {
    request.mockResolvedValue({
      data: {
        breadcrumbs: [],
        folders: [
          { ...folder, canDelete: false },
          { id: '56', title: 'Доступная папка', canDelete: true },
        ],
        files: [],
        permissions: { canWrite: false, canDelete: true },
      },
    });
    render(<ScopedDocuments requestScope={scope} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Действия: ' + title }));
    const menu = await screen.findByRole('menu');
    const remove = within(menu).queryByRole('menuitem', { name: 'Удалить' });
    if (allowed) await waitFor(() => expect(remove).toBeVisible());
    else expect(remove).toBeNull();
  });

  it.each([
    { canManageAccess: false, readOnly: false },
    { canManageAccess: true, readOnly: true },
  ])('скрывает действие по ограничениям блока или сервера (%s)', async ({ canManageAccess, readOnly }) => {
    loadDocuments(canManageAccess);
    render(<ScopedDocuments requestScope={scope} rootFolderId={folder.id} readOnly={readOnly} />);

    await screen.findByText('Папка пуста');
    expect(screen.queryByRole('button', { name: /Доступ к папке/ })).not.toBeInTheDocument();
  });
});
