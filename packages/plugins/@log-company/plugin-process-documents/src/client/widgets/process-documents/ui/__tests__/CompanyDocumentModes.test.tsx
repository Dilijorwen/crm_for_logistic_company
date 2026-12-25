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
import { FlowContext, SingleRecordResource } from '@nocobase/flow-engine';
import type { Collection } from '@nocobase/flow-engine';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FORM_DOCUMENT_DRAFT_HEADER, FORM_DOCUMENT_REMOVALS_HEADER } from '../../../../../contracts/processDocuments';
import { ProcessDocumentsBlock } from '../ProcessDocumentsBlock';
import { FormFolderUpload } from '../FormFolderUpload';
import type { DocumentFormBinding, ShipmentDocumentDraftBinding } from '../FormFolderUpload';

const { request, get } = vi.hoisted(() => ({ request: vi.fn(), get: vi.fn() }));
const client = { request, resource: () => ({ get }), app: { eventBus: new EventTarget() } };
vi.mock('@nocobase/client', () => ({ Plugin: class {}, useAPIClient: () => client, css: () => '' }));
vi.mock(
  '@log-company/plugin-process-governance/client',
  async () =>
    import('../../../../../../../plugin-process-governance/src/client/shared/lib/process-context/recordContext'),
);
vi.mock('../../model/useProcessTarget', () => ({}));

const modelContext = { collection: 'our_companies', filterByTk: '10' };
const collection = {
  getFields: () => [{ name: 'documents', title: 'Документы', interface: 'attachment', target: 'attachments' }],
} as unknown as Collection;
const props = { modelContext, getCollection: () => collection, canUpdateField: async () => true };
const folder = { id: '55', title: 'По запросам' };
const corporateFolder = { id: '56', title: 'Учредительные документы' };
const contractFolder = { id: '57', title: 'Контракт' };
const permissions = { canRead: true, canWrite: true, canDelete: true, canManageAccess: true };

describe('Режимы документов в компании', () => {
  beforeEach(() => {
    request.mockReset();
    get.mockReset();
    request.mockImplementation(async ({ url, data }) => ({
      data:
        url === 'processDocuments:attachmentPermissions'
          ? { canRead: true, canWrite: false, canDelete: false }
          : url === 'processDocumentDrafts:shipmentPermissions'
            ? { data: { canRead: true, canWrite: true } }
            : url === 'processDocumentDrafts:stage'
              ? { data: { token: 'batch', files: [{ id: 'draft-file', name: 'Договор.txt', size: 4 }] } }
              : url === 'processDocumentDrafts:discard'
                ? true
                : {
                    currentFolder:
                      data?.folderId === '56'
                        ? corporateFolder
                        : data?.folderId === '57'
                          ? contractFolder
                          : data?.folderId
                            ? folder
                            : null,
                    breadcrumbs:
                      data?.folderId == null
                        ? []
                        : [
                            folder,
                            ...(data?.folderId === '56'
                              ? [corporateFolder]
                              : data?.folderId === '57'
                                ? [contractFolder]
                                : []),
                          ],
                    folders:
                      data?.folderId === null
                        ? [folder]
                        : data?.companyId && data?.folderId === '55'
                          ? [corporateFolder, contractFolder]
                          : [],
                    files: [{ id: '12', title: data?.folderId === '57' ? 'Контракт.pdf' : 'Устав.pdf' }],
                    permissions,
                  },
    }));
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: (query: string) => ({ matches: false, media: query, addListener: vi.fn(), removeListener: vi.fn() }),
    });
  });

  it('работает с отдельной папкой выбранной карточки ДТ и загружает папку без сохранения машины', async () => {
    const { rerender } = render(<ProcessDocumentsBlock shipmentId="42" />);
    await screen.findByRole('button', { name: 'Устав.pdf' });
    expect(screen.getByRole('heading', { name: 'Документы ДТ' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Документы ДТ' })).toBeNull();

    const row = await screen.findByRole('button', { name: folder.title });
    expect(screen.queryByRole('button', { name: 'Настроить доступ' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: `Удалить папку «${folder.title}»` })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Загрузить/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Новая папка' })).not.toBeInTheDocument();
    fireEvent.click(row);
    expect(row).toHaveAttribute('aria-expanded', 'true');
    expect(screen.queryByRole('button', { name: /Добавить в папку/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Действия: ' + folder.title }));
    const menu = await screen.findByRole('menu');
    await waitFor(() => expect(within(menu).getByRole('menuitem', { name: 'Создать папку' })).toBeVisible());
    expect(screen.queryByRole('button', { name: 'Переименовать папку' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Доступ к папке' })).not.toBeInTheDocument();
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Загрузить папку' }));
    const folderInput = document.querySelector('input[webkitdirectory]');
    if (!folderInput) throw new Error('Не найден выбор папки.');
    const file = new File(['test'], 'Договор.txt');
    Object.defineProperty(file, 'webkitRelativePath', { value: 'Скан/Договор.txt' });
    fireEvent.change(folderInput, { target: { files: [file] } });
    await waitFor(() => {
      const upload = request.mock.calls.find(([config]) => config.url === 'processDocuments:uploadFiles')?.[0];
      const query = upload?.data;
      expect(query?.get('shipmentId')).toBe('42');
      expect(query?.get('folderId')).toBe(folder.id);
      expect(JSON.parse(query?.get('filePaths'))).toEqual(['Скан/Договор.txt']);
    });

    fireEvent.click(row);
    expect(row).toHaveAttribute('aria-expanded', 'false');
    rerender(<ProcessDocumentsBlock shipmentId="43" />);
    await screen.findByRole('button', { name: 'Устав.pdf' });
    expect(request).toHaveBeenLastCalledWith(
      expect.objectContaining({ url: 'processDocuments:list', data: { shipmentId: '43', folderId: null } }),
    );
  });

  it.each(['ПКМ', 'троеточие'])('показывает действия только в меню подпапки карточки ДТ через %s', async (trigger) => {
    const department = { id: '60', title: 'Менеджеры' };
    const nested = { id: '61', title: 'Инвойсы' };
    request.mockImplementation(async ({ data }) => ({
      data: {
        breadcrumbs: data.folderId ? [department] : [],
        currentFolder: data.folderId ? department : null,
        folders: data.folderId ? [nested] : [department],
        files: [],
        permissions: { ...permissions, canRename: true },
      },
    }));
    render(<ProcessDocumentsBlock shipmentId="42" />);
    const row = await screen.findByRole('button', { name: 'Менеджеры' });
    if (trigger === 'ПКМ') fireEvent.contextMenu(row);
    else fireEvent.click(screen.getByRole('button', { name: 'Действия: Менеджеры' }));
    const systemMenu = await screen.findByRole('menu');
    expect(within(systemMenu).queryByRole('menuitem', { name: 'Удалить' })).toBeNull();
    expect(within(systemMenu).queryByRole('menuitem', { name: 'Переименовать' })).toBeNull();
    await waitFor(() => expect(within(systemMenu).getByRole('menuitem', { name: 'Права папки' })).toBeVisible());
    fireEvent.click(within(systemMenu).getByRole('menuitem', { name: 'Открыть' }));
    const folderRow = await screen.findByRole('button', { name: 'Инвойсы' });
    expect(screen.queryByRole('button', { name: 'Переименовать папку' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Доступ к папке' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Удалить папку «Инвойсы»' })).not.toBeInTheDocument();
    if (trigger === 'ПКМ') fireEvent.contextMenu(folderRow);
    else fireEvent.click(screen.getByRole('button', { name: 'Действия: Инвойсы' }));
    const menu = await screen.findByRole('menu');
    await waitFor(() => {
      expect(within(menu).getByRole('menuitem', { name: 'Переименовать' })).toBeVisible();
      expect(within(menu).getByRole('menuitem', { name: 'Права папки' })).toBeVisible();
      expect(within(menu).getByRole('menuitem', { name: 'Удалить' })).toBeVisible();
    });
  });

  it.each(['upload', 'view'] as const)(
    'показывает заголовок сохранённой карточки ДТ в режиме %s',
    async (folderMode) => {
      render(
        <ProcessDocumentsBlock folderMode={folderMode} modelContext={{ collection: 'shipments', filterByTk: '42' }} />,
      );
      await screen.findByRole('button', { name: 'Устав.pdf' });
      expect(screen.getByRole('heading', { name: 'Документы ДТ' })).toBeVisible();
      expect(screen.queryByRole('button', { name: 'Документы' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Документы ДТ' })).toBeNull();
    },
  );

  it('показывает заголовок документов машины отдельно от навигации по папкам', async () => {
    render(
      <ProcessDocumentsBlock folderMode="view" modelContext={{ collection: 'transport_runs', filterByTk: '87' }} />,
    );
    expect(await screen.findByRole('heading', { name: 'Документы ТС' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Документы ТС' })).toBeNull();
    const row = await screen.findByRole('button', { name: folder.title });
    fireEvent.click(row);
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith(
        expect.objectContaining({ url: 'processDocuments:list', data: { runId: '87', folderId: folder.id } }),
      ),
    );
    expect(row).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(row);
    expect(row).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByRole('heading', { name: 'Документы ТС' })).toBeVisible();
  });

  it.each([
    { collection: 'shipments', filterByTk: '42', canDelete: true },
    { collection: 'transport_runs', filterByTk: '87', canDelete: true },
    { collection: 'transport_runs', filterByTk: '87', canDelete: false },
  ])(
    'показывает удаление в карточке ($collection, право $canDelete) по ответу сервера',
    async ({ collection, filterByTk, canDelete }) => {
      request.mockResolvedValue({
        data: {
          breadcrumbs: [],
          folders: [],
          files: [{ id: '12', title: 'Документ.pdf' }],
          permissions: { canWrite: false, canRename: true, canDelete },
        },
      });
      render(<ProcessDocumentsBlock folderMode="view" modelContext={{ collection, filterByTk }} />);
      fireEvent.click(await screen.findByRole('button', { name: 'Действия: Документ.pdf' }));
      await screen.findByRole('menuitem', { name: 'Скачать' });
      expect(!!screen.queryByRole('menuitem', { name: 'Удалить' })).toBe(canDelete);
      expect(screen.queryByRole('menuitem', { name: 'Переименовать' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Загрузить/ })).not.toBeInTheDocument();
    },
  );

  it('находит папку компании без настроек и открывает её только на чтение', async () => {
    render(<ProcessDocumentsBlock {...props} folderMode="view" />);
    expect(await screen.findByRole('button', { name: 'Устав.pdf' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Учредительные документы' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Загрузить|Удалить|Новая папка|Доступ к папке/ })).toBeNull();
    expect(screen.queryByRole('tab')).toBeNull();
    expect(request).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'processDocuments:list',
        data: { companyId: '10', companyArea: 'company', folderId: '56' },
      }),
    );
  });

  it('держит выбранные файлы в черновике создания и удаляет его при закрытии формы', async () => {
    const resource = {
      getMeta: () => undefined,
      getFilterByTk: () => undefined,
      getResourceName: () => 'our_companies',
      isNewRecord: true,
      addRequestHeader: vi.fn(),
      removeRequestHeader: vi.fn(),
      on: vi.fn(),
      off: vi.fn(),
    };
    const form = { resource, model: { emitter: { on: vi.fn(), off: vi.fn() } } };
    const { unmount } = render(
      <ProcessDocumentsBlock
        folderMode="upload"
        modelContext={{ collection: 'our_companies' }}
        findForm={() => form as unknown as DocumentFormBinding}
      />,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Загрузить' }));
    const dialog = await screen.findByRole('dialog', { name: 'Загрузка документов' });
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Выбрать папку' })).toBeVisible());
    const input = dialog.querySelector('input[type="file"][multiple]:not([webkitdirectory])');
    if (!input) throw new Error('Не найдено поле выбора файлов');
    fireEvent.change(input, { target: { files: [new File(['test'], 'Договор.txt')] } });
    expect(
      await within(await screen.findByRole('list', { name: 'Файлы, ожидающие сохранения' })).findByText('Договор.txt'),
    ).toBeTruthy();
    expect(resource.addRequestHeader.mock.calls).toEqual([
      ['X-Log-Company-Form-Documents', 'pending'],
      ['X-Log-Company-Form-Documents', 'batch'],
    ]);
    expect(request).not.toHaveBeenCalledWith(expect.objectContaining({ url: 'processDocuments:uploadFiles' }));
    expect(request).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'processDocumentDrafts:stage',
        params: { resource: 'our_companies', recordId: null },
      }),
    );
    unmount();
    expect(request).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'processDocumentDrafts:discard',
        data: { tokens: ['batch'] },
      }),
    );
  });

  it('отправляет черновик только со штатным сохранением нового машины и оставляет его после ошибки', async () => {
    request.mockResolvedValueOnce({ data: { data: { canRead: true, canWrite: true } } }).mockResolvedValueOnce({
      data: {
        data: {
          token: 'batch',
          files: [{ id: 'draft-file', name: 'Транспортное средство/Документы/Договор.txt', size: 4 }],
        },
      },
    });

    const resource = new SingleRecordResource(new FlowContext()).setResourceName('transport_runs');
    resource.isNewRecord = true;
    const saveRequest = vi
      .fn()
      .mockRejectedValueOnce(new Error('Исправьте данные ТС.'))
      .mockResolvedValueOnce({ data: { data: { id: '99' } } });
    resource.setAPIClient({ request: saveRequest } as unknown as Parameters<typeof resource.setAPIClient>[0]);
    const form = { resource, model: { emitter: { on: vi.fn(), off: vi.fn() } } };
    render(
      <ProcessDocumentsBlock
        folderMode="upload"
        modelContext={{ collection: 'transport_runs' }}
        findForm={() => form as unknown as DocumentFormBinding}
      />,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Загрузить' }));
    expect(screen.getByRole('button', { name: 'Новая папка' })).toBeVisible();
    expect(screen.getByText('Документы ТС')).toBeVisible();
    const file = new File(['test'], 'Договор.txt');
    Object.defineProperty(file, 'webkitRelativePath', { value: 'Транспортное средство/Документы/Договор.txt' });
    const input = (await screen.findByRole('dialog', { name: 'Загрузка документов' })).querySelector(
      'input[webkitdirectory]',
    );
    if (!input) throw new Error('Не найден выбор папки.');
    fireEvent.change(input, { target: { files: [file] } });
    fireEvent.click(await screen.findByRole('button', { name: 'Транспортное средство' }));
    fireEvent.click(screen.getByRole('button', { name: 'Документы' }));
    expect(screen.queryByRole('button', { name: '..' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Транспортное средство' })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('Черновик')).toBeVisible();
    expect(screen.getByText('При сохранении добавится 1 файл')).toBeVisible();
    expect(screen.getByText('Договор.txt')).toBeVisible();
    const staged = request.mock.calls.find(([config]) => config.url === 'processDocumentDrafts:stage')?.[0];
    expect(staged.params).toEqual({ resource: 'transport_runs', recordId: null });
    expect(JSON.parse(staged.data.get('filePaths'))).toEqual(['Транспортное средство/Документы/Договор.txt']);
    expect(saveRequest).not.toHaveBeenCalled();
    await act(async () => {
      await expect(resource.save({ test: 'рейс' })).rejects.toBeDefined();
    });
    expect(screen.getByText('Договор.txt')).toBeTruthy();
    await act(async () => {
      await resource.save({ test: 'рейс' });
    });
    expect(saveRequest.mock.calls.map(([config]) => config.headers['X-Log-Company-Form-Documents'])).toEqual([
      'batch',
      'batch',
    ]);
    expect(screen.queryByText('Договор.txt')).toBeNull();
    expect(request).not.toHaveBeenCalledWith(expect.objectContaining({ url: 'processDocumentDrafts:discard' }));
  });

  it('показывает действия в корне документов сохранённого машины и внутри папок', async () => {
    render(
      <ProcessDocumentsBlock folderMode="upload" modelContext={{ collection: 'transport_runs', filterByTk: '99' }} />,
    );
    expect(await screen.findByRole('heading', { name: 'Документы ТС' })).toBeVisible();
    const folderButton = await screen.findByRole('button', { name: folder.title });
    fireEvent.click(await screen.findByRole('button', { name: /Загрузить/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Загрузка документов' });
    await waitFor(() => {
      expect(within(dialog).getByRole('button', { name: 'Выбрать файлы' })).toBeVisible();
      expect(within(dialog).getByRole('button', { name: 'Выбрать папку' })).toBeVisible();
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(screen.getByRole('button', { name: 'Новая папка' })).toBeVisible();

    fireEvent.click(folderButton);
    expect(folderButton).toHaveAttribute('aria-expanded', 'true');
    fireEvent.contextMenu(folderButton);
    await waitFor(() => expect(screen.getByRole('menuitem', { name: 'Загрузить файлы' })).toBeVisible());
    expect(screen.getByRole('menuitem', { name: 'Загрузить папку' })).toBeVisible();
    expect(screen.getByRole('menuitem', { name: 'Создать папку' })).toBeVisible();
    expect(await screen.findByRole('button', { name: /Загрузить/ })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Новая папка' })).toBeVisible();
  });

  it('не подменяет отсутствующую папку корнем компании', async () => {
    request.mockResolvedValueOnce({
      data: {
        breadcrumbs: [],
        folders: [],
        files: [{ id: '15', title: 'Файл из корня.pdf' }],
        permissions,
      },
    });
    render(<ProcessDocumentsBlock {...props} folderMode="view" />);
    expect(await screen.findByText(/Папка «По запросу» отсутствует или недоступна/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Файл из корня.pdf' })).toBeNull();
  });

  it.each(['our_companies', 'shipments', 'transport_runs'] as const)(
    'удаляет файл %s только вместе с формой и обновляет второй открытый список',
    async (collection) => {
      const deletionVersion = 'a'.repeat(64);
      const expectedHeader = collection + ',10,file:12:' + deletionVersion;
      const current = { collection, filterByTk: '10' };
      const resource = new SingleRecordResource(new FlowContext()).setResourceName(collection);
      resource.setFilterByTk(10);
      const form = { resource, model: { emitter: { on: vi.fn(), off: vi.fn() } } };
      let removed = false;
      const load = request.getMockImplementation();
      request.mockImplementation(async (config) => {
        if (config.url === 'processDocumentDrafts:shipmentPermissions')
          return { data: { data: { canRead: true, canWrite: false } } };
        const response = await load?.(config);
        if (config.url === 'processDocuments:list') {
          if (removed) response.data.files = [];
          else response.data.files[0].deletionVersion = deletionVersion;
        }
        return response;
      });
      const save = vi
        .fn()
        .mockRejectedValueOnce({ response: { status: 409, data: { message: 'Документ изменился.' } } })
        .mockImplementationOnce(async () => {
          removed = true;
          return { data: { data: { id: 10 } } };
        });
      resource.setAPIClient({ request: save } as unknown as Parameters<typeof resource.setAPIClient>[0]);
      const details = render(<ProcessDocumentsBlock modelContext={current} folderMode="view" />);
      const view = within(details.container);
      const editor = render(
        <ProcessDocumentsBlock
          modelContext={current}
          folderMode="upload"
          findForm={() => form as unknown as DocumentFormBinding}
        />,
      );
      const edit = within(editor.container);
      await view.findByText('Устав.pdf');
      async function mark() {
        fireEvent.click(await edit.findByRole('button', { name: 'Действия: Устав.pdf' }));
        fireEvent.click(await screen.findByRole('menuitem', { name: 'Удалить' }));
        const dialog = await screen.findByRole('dialog');
        expect(dialog).toHaveTextContent('только после сохранения');
        fireEvent.click(within(dialog).getByRole('button', { name: 'Удалить' }));
        expect(await edit.findByText('К удалению')).toBeVisible();
        expect(edit.getByText('Устав.pdf')).toBeVisible();
        expect(edit.queryByRole('button', { name: 'Действия: Устав.pdf' })).toBeNull();
        expect(view.getByText('Устав.pdf')).toBeVisible();
        expect(resource.getRequestOptions().headers?.[FORM_DOCUMENT_REMOVALS_HEADER]).toBe(expectedHeader);
      }
      await mark();
      fireEvent.click(edit.getByRole('button', { name: 'Вернуть' }));
      await edit.findByText('Устав.pdf');
      expect(resource.getRequestOptions().headers?.[FORM_DOCUMENT_REMOVALS_HEADER]).toBeUndefined();
      await mark();
      await act(async () => {
        await expect(resource.save({}, { refresh: false })).rejects.toBeDefined();
      });
      expect(resource.getRequestOptions().headers?.[FORM_DOCUMENT_REMOVALS_HEADER]).toBe(expectedHeader);
      expect(edit.getByText('К удалению')).toBeVisible();
      expect(view.getByText('Устав.pdf')).toBeVisible();
      expect(request).not.toHaveBeenCalledWith(expect.objectContaining({ url: 'processDocuments:deleteFile' }));
      await act(async () => {
        await resource.save({}, { refresh: false });
      });
      expect(save.mock.calls[1][0].headers[FORM_DOCUMENT_REMOVALS_HEADER]).toBe(expectedHeader);
      await waitFor(() => expect(view.queryByText('Устав.pdf')).toBeNull());
      expect(resource.getRequestOptions().headers?.[FORM_DOCUMENT_REMOVALS_HEADER]).toBeUndefined();
    },
  );

  function renderEditForm(collection: 'transport_runs' | 'shipments' | 'our_companies') {
    const resource = new SingleRecordResource(new FlowContext()).setResourceName(collection);
    resource.setFilterByTk('10');
    const form = { resource, model: { emitter: { on: vi.fn(), off: vi.fn() } } };
    render(
      <ProcessDocumentsBlock
        {...props}
        modelContext={{ collection, filterByTk: '10' }}
        folderMode="upload"
        findForm={() => form as unknown as DocumentFormBinding}
      />,
    );
    return resource;
  }

  function dropContract(destination: HTMLElement) {
    fireEvent.drop(destination, {
      dataTransfer: { items: [], types: ['Files'], files: [new File(['test'], 'Договор.txt')] },
    });
  }

  it('не показывает корневой черновик внутри папки при ожидании, ошибке и повторной загрузке', async () => {
    const load = request.getMockImplementation();
    let rejectFolder: ((error: Error) => void) | undefined;
    request.mockImplementation((config) => {
      if (config.url === 'processDocuments:list' && config.data.folderId === folder.id && !rejectFolder)
        return new Promise((_resolve, reject) => {
          rejectFolder = reject;
        });
      return load?.(config);
    });
    const resource = renderEditForm('transport_runs');
    const row = await screen.findByRole('button', { name: folder.title });
    dropContract(screen.getByRole('region', { name: 'Список документов' }));
    await screen.findByText('Договор.txt');
    fireEvent.click(row);
    await waitFor(() => expect(rejectFolder).toBeDefined());
    expect(screen.getAllByText('Договор.txt')).toHaveLength(1);
    rejectFolder?.(new Error('Папка временно недоступна'));
    await screen.findByText('Папка временно недоступна');
    expect(screen.getAllByText('Договор.txt')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    await waitFor(() => expect(screen.getAllByText('Устав.pdf')).toHaveLength(2));
    expect(screen.getAllByText('Договор.txt')).toHaveLength(1);
    expect(resource.getRequestOptions().headers?.[FORM_DOCUMENT_DRAFT_HEADER]).toBe('batch');
  });

  it.each(['transport_runs', 'shipments'] as const)(
    'защищает папку с черновиком и её родителя от удаления в форме %s',
    async (collection) => {
      const parent = { id: '60', title: 'Документы перевозчика' };
      const child = { id: '61', title: 'Инвойсы' };
      const load = request.getMockImplementation();
      request.mockImplementation((config) => {
        if (config.url !== 'processDocuments:list') return load?.(config);
        const nested = config.data.folderId === parent.id;
        return Promise.resolve({
          data: {
            permissions,
            currentFolder: nested ? parent : null,
            breadcrumbs: nested ? [parent] : [],
            folders: nested ? [child] : [parent],
            files: [],
          },
        });
      });
      const resource = renderEditForm(collection);
      fireEvent.click(await screen.findByRole('button', { name: parent.title }));
      dropContract(await screen.findByRole('button', { name: child.title }));
      await screen.findByText('При сохранении добавится 1 файл');
      for (const title of [child.title, parent.title]) {
        fireEvent.click(await screen.findByRole('button', { name: 'Действия: ' + title }));
        const menu = within(await screen.findByRole('menu'));
        expect(menu.getByRole('menuitem', { name: 'Удалить' })).toHaveAttribute('aria-disabled', 'true');
        fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape', keyCode: 27 });
        await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
      }
      expect(resource.getRequestOptions().headers?.[FORM_DOCUMENT_DRAFT_HEADER]).toBe('batch');
      expect(resource.getRequestOptions().headers?.[FORM_DOCUMENT_REMOVALS_HEADER]).toBeUndefined();
      fireEvent.click(screen.getByRole('button', { name: 'Очистить черновик' }));
      await waitFor(() => expect(screen.queryByText('При сохранении добавится 1 файл')).toBeNull());
      fireEvent.click(screen.getByRole('button', { name: 'Действия: ' + parent.title }));
      expect(await screen.findByRole('menuitem', { name: 'Удалить' })).not.toHaveAttribute('aria-disabled', 'true');
    },
  );

  it('повторно проверяет черновики после запоздалого подтверждения удаления папки', async () => {
    const load = request.getMockImplementation();
    let finishSummary: (() => void) | undefined;
    request.mockImplementation((config) => {
      if (config.url !== 'processDocuments:folderDeleteSummary') return load?.(config);
      return new Promise((resolve) => {
        finishSummary = () =>
          resolve({ data: { title: folder.title, folders: 0, files: 0, deletionVersion: 'a'.repeat(64) } });
      });
    });
    const resource = renderEditForm('transport_runs');
    const row = await screen.findByRole('button', { name: folder.title });
    fireEvent.contextMenu(row);
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Удалить' }));
    await waitFor(() => expect(finishSummary).toBeDefined());
    dropContract(row);
    await screen.findByText('При сохранении добавится 1 файл');
    finishSummary?.();
    const confirmation = within(await screen.findByRole('dialog'));
    fireEvent.click(confirmation.getByRole('button', { name: 'Удалить папку' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(resource.getRequestOptions().headers?.[FORM_DOCUMENT_REMOVALS_HEADER]).toBeUndefined();
    expect(resource.getRequestOptions().headers?.[FORM_DOCUMENT_DRAFT_HEADER]).toBe('batch');
    expect(screen.getByText('+1')).toBeVisible();
  });

  it('показывает импортированную папку отдельно от одноимённой сохранённой папки', async () => {
    const load = request.getMockImplementation();
    const path = folder.title + '/Договор.txt';
    request.mockImplementation((config) => {
      if (config.url !== 'processDocumentDrafts:stage') return load?.(config);
      return Promise.resolve({
        data: { data: { token: 'batch', files: [{ id: 'draft-file', name: path, size: 4 }] } },
      });
    });
    const resource = renderEditForm('transport_runs');
    const saved = await screen.findByRole('button', { name: folder.title });
    fireEvent.click(screen.getByRole('button', { name: 'Загрузить' }));
    const dialog = await screen.findByRole('dialog', { name: 'Загрузка документов' });
    const input = dialog.querySelector('input[webkitdirectory]');
    if (!input) throw new Error('Не найден выбор папки.');
    const file = new File(['test'], 'Договор.txt');
    Object.defineProperty(file, 'webkitRelativePath', { value: path });
    fireEvent.change(input, { target: { files: [file] } });
    await screen.findByText('При сохранении добавится 1 файл');
    expect(screen.getAllByText('+1')).toHaveLength(1);
    fireEvent.click(saved);
    await waitFor(() => expect(screen.getAllByText('Устав.pdf')).toHaveLength(2));
    expect(screen.queryByText('Договор.txt')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: folder.title + ' (новая папка)' }));
    expect(screen.getAllByText('Договор.txt')).toHaveLength(1);
    expect(resource.getRequestOptions().headers?.[FORM_DOCUMENT_DRAFT_HEADER]).toBe('batch');
    fireEvent.contextMenu(saved);
    expect(await screen.findByRole('menuitem', { name: 'Удалить' })).toHaveAttribute('aria-disabled', 'true');
  });

  it('не направляет загрузку из корня в подпапку, уже отмеченную на удаление', async () => {
    const load = request.getMockImplementation();
    request.mockImplementation((config) => {
      if (config.url !== 'processDocuments:folderDeleteSummary') return load?.(config);
      return Promise.resolve({ data: { title: folder.title, folders: 0, files: 0, deletionVersion: 'a'.repeat(64) } });
    });
    const resource = renderEditForm('transport_runs');
    fireEvent.contextMenu(await screen.findByRole('button', { name: folder.title }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Удалить' }));
    const confirmation = within(await screen.findByRole('dialog'));
    fireEvent.click(confirmation.getByRole('button', { name: 'Удалить папку' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const file = new File(['test'], 'Договор.txt');
    Object.defineProperty(file, 'webkitRelativePath', { value: folder.title + '/Договор.txt' });
    fireEvent.contextMenu(screen.getByRole('region', { name: 'Список документов' }));
    const picker = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(function (this: HTMLInputElement) {
      fireEvent.change(this, { target: { files: [file] } });
    });
    try {
      fireEvent.click(await screen.findByRole('menuitem', { name: 'Загрузить папку' }));
      await screen.findByText(/Сначала отмените удаление папки|При сохранении добавится/);
      expect(request.mock.calls.some(([config]) => config.url === 'processDocumentDrafts:stage')).toBe(false);
      expect(screen.getByText('Сначала отмените удаление папки, в которую добавляете файлы.')).toBeVisible();
      expect(resource.getRequestOptions().headers?.[FORM_DOCUMENT_DRAFT_HEADER]).toBeUndefined();
      expect(resource.getRequestOptions().headers?.[FORM_DOCUMENT_REMOVALS_HEADER]).toContain('folder:' + folder.id);
    } finally {
      picker.mockRestore();
    }
  });

  it('привязывает черновик к ID подпапки компании и сохраняет его в ней при переименовании', async () => {
    const load = request.getMockImplementation();
    let child = { id: '60', title: 'Архив' };
    request.mockImplementation(async (config) => {
      if (config.url === 'processDocuments:renameEntry') {
        child = { ...child, title: config.data.title };
        return { data: true };
      }
      if (config.url === 'processDocumentDrafts:stage') {
        const [name] = JSON.parse(config.data.get('filePaths'));
        return { data: { data: { token: 'batch', files: [{ id: 'draft-file', name, size: 4 }] } } };
      }
      if (config.url === 'processDocuments:list' && [child.id, corporateFolder.id].includes(config.data.folderId)) {
        const inside = config.data.folderId === child.id;
        return {
          data: {
            currentFolder: inside ? child : corporateFolder,
            breadcrumbs: [folder, corporateFolder, ...(inside ? [child] : [])],
            folders: inside ? [] : [child],
            files: [],
            permissions: { ...permissions, canRename: true },
          },
        };
      }
      return load?.(config);
    });
    const resource = renderEditForm('our_companies');
    const row = await screen.findByRole('button', { name: child.title });
    dropContract(row);
    await screen.findByText('При сохранении добавится 1 файл');
    fireEvent.contextMenu(row);
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Переименовать' }));
    const dialog = within(await screen.findByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('Новое имя'), { target: { value: 'Сканы' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Сохранить' }));
    const renamed = await screen.findByRole('button', { name: 'Сканы' });
    expect(screen.queryByRole('button', { name: 'Архив' })).toBeNull();
    const staged = request.mock.calls.find(([config]) => config.url === 'processDocumentDrafts:stage')?.[0];
    expect(staged.params).toEqual({ resource: 'our_companies', recordId: '10', folderId: '60' });
    expect(staged.data.get('filePaths')).toBe(JSON.stringify(['Договор.txt']));
    fireEvent.click(renamed);
    expect(await screen.findByText('Договор.txt')).toBeVisible();
    expect(resource.getRequestOptions().headers?.[FORM_DOCUMENT_DRAFT_HEADER]).toBe('batch');
  });

  it('заменяет удаление файла удалением родителя и позволяет отменить его без потери загрузок', async () => {
    const resource = new SingleRecordResource(new FlowContext()).setResourceName('transport_runs');
    resource.setFilterByTk('10');
    const form = { resource, model: { emitter: { on: vi.fn(), off: vi.fn() } } };
    const parent = { id: '60', title: 'Документы перевозчика' };
    const file = { id: '61', title: 'Акт.pdf', deletionVersion: 'a'.repeat(64) };
    const rootFile = { id: '62', title: 'Заявка.pdf', deletionVersion: 'c'.repeat(64) };
    const summary = { title: parent.title, folders: 0, files: 1, deletionVersion: 'b'.repeat(64) };
    const load = request.getMockImplementation();
    request.mockImplementation(async (config) => {
      if (config.url === 'processDocuments:folderDeleteSummary') return { data: summary };
      if (config.url !== 'processDocuments:list') return load?.(config);
      return {
        data: config.data.folderId
          ? { permissions, currentFolder: parent, breadcrumbs: [parent], folders: [], files: [file] }
          : { permissions, breadcrumbs: [], folders: [parent], files: [rootFile] },
      };
    });
    render(
      <ProcessDocumentsBlock
        modelContext={{ collection: 'transport_runs', filterByTk: '10' }}
        folderMode="upload"
        findForm={() => form as unknown as DocumentFormBinding}
      />,
    );
    const header = () => resource.getRequestOptions().headers?.[FORM_DOCUMENT_REMOVALS_HEADER];
    async function mark(title: string, button: string) {
      fireEvent.click(await screen.findByRole('button', { name: 'Действия: ' + title }));
      fireEvent.click(await screen.findByRole('menuitem', { name: 'Удалить' }));
      const dialog = await screen.findByRole('dialog');
      fireEvent.click(within(dialog).getByRole('button', { name: button }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    }
    fireEvent.click(await screen.findByRole('button', { name: parent.title }));
    await mark(file.title, 'Удалить');
    expect(header()).toBe('transport_runs,10,file:61:' + file.deletionVersion);
    fireEvent.click(await screen.findByRole('button', { name: parent.title }));
    expect(screen.queryByText(file.title)).toBeNull();
    expect(screen.getByText('−1')).toBeVisible();
    await mark(parent.title, 'Удалить папку');
    expect(header()).toBe('transport_runs,10,folder:60:' + summary.deletionVersion);
    await mark(rootFile.title, 'Удалить');
    expect(header()).toBe(
      'transport_runs,10,folder:60:' + summary.deletionVersion + ',file:62:' + rootFile.deletionVersion,
    );
    expect(screen.getByText('При сохранении удалятся 1 файл и 1 папка')).toBeVisible();
    const undo = screen.getAllByRole('button', { name: 'Вернуть' });
    expect(undo).toHaveLength(2);
    fireEvent.click(undo[1]);
    expect(header()).toBe('transport_runs,10,file:62:' + rootFile.deletionVersion);
    expect(screen.getByRole('button', { name: parent.title })).toBeEnabled();
    expect(screen.getByText('При сохранении удалится 1 файл')).toBeVisible();
    expect(request).not.toHaveBeenCalledWith(expect.objectContaining({ url: 'processDocuments:deleteFolder' }));
    fireEvent.drop(screen.getByRole('region', { name: 'Список документов' }), {
      dataTransfer: { items: [], types: ['Files'], files: [new File(['test'], 'Договор.txt')] },
    });
    await screen.findByText('Договор.txt');
    fireEvent.click(await screen.findByRole('button', { name: 'Отменить удаление' }));
    await screen.findByRole('button', { name: parent.title });
    expect(header()).toBeUndefined();
    expect(resource.getRequestOptions().headers?.[FORM_DOCUMENT_DRAFT_HEADER]).toBe('batch');
    expect(screen.getByText('Договор.txt')).toBeVisible();
    expect(request).not.toHaveBeenCalledWith(expect.objectContaining({ url: 'processDocumentDrafts:discard' }));
  });

  it('обновляет открытые подробности только нужного разрешения после успешной отправки файлов', async () => {
    const resource = new SingleRecordResource(new FlowContext()).setResourceName('permit_documents');
    resource.setFilterByTk(42);
    const form = { resource, model: { emitter: { on: vi.fn(), off: vi.fn() } } };
    const documents = [{ id: '1', title: 'Первый.pdf' }];
    get.mockImplementation(async ({ filterByTk }) => ({
      data: {
        data: { documents: String(filterByTk) === '42' ? [...documents] : [] },
        meta: { allowedActions: { update: [42] } },
      },
    }));
    request.mockImplementation(async ({ url }) => ({
      data:
        url === 'processDocumentDrafts:stage'
          ? { data: { token: 'batch', files: [{ id: 'draft-file', name: 'Договор.txt', size: 4 }] } }
          : { canRead: true, canWrite: true, canDelete: true },
    }));
    const save = vi
      .fn()
      .mockRejectedValueOnce(new Error('Ошибка сохранения'))
      .mockImplementationOnce(async () => {
        documents.push({ id: '2', title: 'Договор.txt' });
        return { data: { data: { id: 42 } } };
      });
    resource.setAPIClient({ request: save } as unknown as Parameters<typeof resource.setAPIClient>[0]);
    const permit = { collection: 'permit_documents', filterByTk: '42' };
    const details = render(<ProcessDocumentsBlock {...props} modelContext={permit} folderMode="view" />);
    const other = render(<ProcessDocumentsBlock {...props} modelContext={{ ...permit, filterByTk: '43' }} />);
    const editor = render(
      <ProcessDocumentsBlock
        {...props}
        modelContext={permit}
        folderMode="upload"
        findForm={() => form as unknown as DocumentFormBinding}
      />,
    );
    const view = within(details.container);
    const edit = within(editor.container);
    await view.findByRole('button', { name: 'Первый.pdf' });
    await within(other.container).findByText('Документов пока нет');
    fireEvent.drop(await edit.findByRole('button', { name: 'Первый.pdf' }), {
      dataTransfer: { items: [], types: ['Files'], files: [new File(['test'], 'Договор.txt')] },
    });
    await edit.findByText('Договор.txt');
    await act(async () => {
      await expect(resource.save({}, { refresh: false })).rejects.toBeDefined();
    });
    expect(view.queryByText('Договор.txt')).toBeNull();
    expect(get).toHaveBeenCalledTimes(3);
    await act(async () => {
      await resource.save({}, { refresh: false });
    });
    editor.unmount();
    expect(await view.findByRole('button', { name: 'Договор.txt' })).toBeVisible();
    expect(view.getByRole('button', { name: 'Первый.pdf' })).toBeVisible();
    expect(get.mock.calls.filter(([params]) => params.filterByTk === '43')).toHaveLength(1);
  });

  it('показывает основное вложение сохранённого контракта', async () => {
    get.mockResolvedValue({
      data: { data: { id: '40', documents: [{ id: '3', title: 'Контракт', extname: '.pdf' }] } },
    });
    render(
      <ProcessDocumentsBlock
        {...props}
        folderMode="view"
        modelContext={{ collection: 'contracts', filterByTk: '40' }}
      />,
    );
    expect(await screen.findByRole('button', { name: 'Контракт.pdf' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Устав.pdf' })).toBeNull();
    expect(get).toHaveBeenCalledWith(
      expect.objectContaining({
        filterByTk: '40',
        appends: expect.arrayContaining(['documents']),
      }),
    );
    expect(request).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'processDocuments:attachmentPermissions',
        data: { resource: 'contracts.documents', recordId: '40' },
      }),
    );
  });

  it('проверяет право просмотра до получения основных вложений контракта', async () => {
    request.mockResolvedValue({ data: { canRead: false, canWrite: false, canDelete: false } });
    render(
      <ProcessDocumentsBlock
        {...props}
        folderMode="view"
        modelContext={{ collection: 'contracts', filterByTk: '40' }}
      />,
    );
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith(expect.objectContaining({ url: 'processDocuments:attachmentPermissions' })),
    );
    expect(get).not.toHaveBeenCalled();
  });

  it('без выбранного режима открывает «По запросу» для просмотра, а не старый интерфейс компании', async () => {
    render(<ProcessDocumentsBlock {...props} />);
    expect(await screen.findByRole('heading', { name: 'Учредительные документы' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Загрузить|Удалить|Обновить/ })).toBeNull();
    expect(request).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'processDocuments:list',
        data: { companyId: '10', companyArea: 'company', folderId: '56' },
      }),
    );
  });

  it('принимает файл при перетаскивании прямо на список сохранённых документов', async () => {
    const resource = new SingleRecordResource(new FlowContext()).setResourceName('our_companies');
    resource.setFilterByTk('10');
    const form = { resource, model: { emitter: { on: vi.fn(), off: vi.fn() } } };
    render(
      <ProcessDocumentsBlock {...props} folderMode="upload" findForm={() => form as unknown as DocumentFormBinding} />,
    );
    const list = await screen.findByRole('region', { name: 'Список документов' });
    expect(within(list).getByRole('button', { name: 'Загрузить' })).toBeTruthy();
    const saved = await within(list).findByRole('button', { name: 'Устав.pdf' });
    expect(screen.queryByRole('button', { name: /Обновить/ })).toBeNull();
    fireEvent.drop(saved, {
      dataTransfer: { items: [], types: ['Files'], files: [new File(['test'], 'Договор.txt')] },
    });
    expect(await within(list).findByText('Договор.txt')).toBeTruthy();
    expect(request).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'processDocumentDrafts:stage',
        params: { resource: 'our_companies', recordId: '10' },
      }),
    );
  });

  it('проверяет ВЭД выбранной компании до показа блока в новой карточке ДТ', async () => {
    request.mockResolvedValueOnce({ data: { data: { canRead: false, canWrite: false } } });
    const resource = new SingleRecordResource(new FlowContext()).setResourceName('shipments');
    resource.isNewRecord = true;
    const form = { resource, model: { context: { formValues: { company: { id: '10' } } } } };
    render(
      <ProcessDocumentsBlock
        modelContext={{ collection: 'shipments' }}
        folderMode="upload"
        findForm={() => form as unknown as DocumentFormBinding}
      />,
    );
    await waitFor(() => {
      expect(request).toHaveBeenCalledWith(
        expect.objectContaining({
          url: 'processDocumentDrafts:shipmentPermissions',
          params: { resource: 'shipments', recordId: null, companyId: '10' },
        }),
      );
      expect(screen.queryByLabelText('Проверка прав на документы')).not.toBeInTheDocument();
    });
    expect(screen.queryByRole('region', { name: 'Список документов' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Папка' })).not.toBeInTheDocument();
    expect(request).toHaveBeenCalledTimes(1);
  });

  it.each(['строку папки', 'открытую подпапку'])(
    'ставит файл и папку в черновик карточки ДТ при сбросе на %s',
    async (mode) => {
      const resource = new SingleRecordResource(new FlowContext()).setResourceName('shipments');
      resource.setFilterByTk('42');
      const form = { resource, model: { emitter: { on: vi.fn(), off: vi.fn() } } };
      render(
        <ProcessDocumentsBlock
          {...props}
          modelContext={{ collection: 'shipments', filterByTk: '42' }}
          folderMode="upload"
          findForm={() => form as unknown as DocumentFormBinding}
        />,
      );
      const row = await screen.findByRole('button', { name: folder.title });
      let destination: HTMLElement = row;
      if (mode === 'открытую подпапку') {
        fireEvent.click(row);
        await waitFor(() => expect(screen.getAllByRole('button', { name: 'Устав.pdf' })).toHaveLength(2));
        destination = screen.getAllByRole('button', { name: 'Устав.pdf' })[1];
      }
      const entry = {
        name: 'Пустая',
        isDirectory: true,
        createReader: () => ({ readEntries: (load: (entries: []) => void) => load([]) }),
      };
      const file = new File(['test'], 'Файл.txt');
      fireEvent.drop(destination, {
        dataTransfer: {
          items: [{ webkitGetAsEntry: () => entry }, { getAsFile: () => file }],
          types: ['Files'],
          files: [file],
        },
      });
      await waitFor(() => {
        const staged = request.mock.calls.find(([config]) => config.url === 'processDocumentDrafts:stage')?.[0];
        expect(staged?.params).toEqual({ resource: 'shipments', recordId: '42', folderId: folder.id });
        expect(staged?.data.get('emptyFolders')).toBe(JSON.stringify(['Пустая']));
        expect(staged?.data.get('filePaths')).toBe(JSON.stringify(['Файл.txt']));
      });
      await screen.findByText('При сохранении добавится 1 файл');
      if (mode === 'открытую подпапку') fireEvent.click(row);
      expect(screen.queryByText('Договор.txt')).toBeNull();
      expect(screen.getByText('+1')).toBeVisible();
      fireEvent.click(row);
      expect(await screen.findByText('Договор.txt')).toBeVisible();
      expect(screen.getByText('Черновик')).toBeVisible();
      expect(request.mock.calls.some(([config]) => config.url === 'processDocuments:uploadFiles')).toBe(false);
    },
  );

  it.each(['transport_runs', 'shipments'] as const)(
    'меняет файл черновика %s через ПКМ и меню троеточия',
    async (collectionName) => {
      const requestDefault = request.getMockImplementation();
      request.mockImplementation((config) => {
        if (config.url !== 'processDocumentDrafts:editFile') return requestDefault?.(config);
        const batch =
          config.data.title === null
            ? null
            : { token: 'batch', files: [{ id: 'draft-file', name: 'Новый.txt', size: 4 }] };
        return Promise.resolve({ data: { data: { batch } } });
      });
      const resource = new SingleRecordResource(new FlowContext()).setResourceName(collectionName);
      resource.isNewRecord = true;
      const removeHeader = vi.spyOn(resource, 'removeRequestHeader');
      const form = { resource, model: { emitter: { on: vi.fn(), off: vi.fn() } } };
      render(
        <ProcessDocumentsBlock
          folderMode="upload"
          modelContext={{ collection: collectionName }}
          findForm={() => form as unknown as DocumentFormBinding}
        />,
      );
      const list = await screen.findByRole('region', { name: 'Список документов' });
      fireEvent.drop(list, {
        dataTransfer: { items: [], types: ['Files'], files: [new File(['test'], 'Договор.txt')] },
      });
      fireEvent.contextMenu(await screen.findByText('Договор.txt'));
      fireEvent.click(await screen.findByRole('menuitem', { name: 'Переименовать' }));
      const rename = await screen.findByRole('dialog');
      expect(within(rename).getByLabelText('Новое имя')).toHaveValue('Договор');
      fireEvent.change(within(rename).getByLabelText('Новое имя'), { target: { value: 'Новый' } });
      fireEvent.click(within(rename).getByRole('button', { name: 'Сохранить' }));

      fireEvent.click(await screen.findByRole('button', { name: 'Действия: Новый.txt' }));
      fireEvent.click(await screen.findByRole('menuitem', { name: 'Удалить' }));
      await screen.findByText('Удалить файл «Новый.txt»?');
      const confirmation = await screen.findByRole('dialog');
      fireEvent.click(within(confirmation).getByRole('button', { name: 'Удалить' }));
      await waitFor(() => expect(screen.queryByText('Новый.txt')).not.toBeInTheDocument());
      expect(
        request.mock.calls
          .filter(([config]) => config.url === 'processDocumentDrafts:editFile')
          .map(([config]) => config.data),
      ).toEqual([
        { token: 'batch', fileId: 'draft-file', title: 'Новый' },
        { token: 'batch', fileId: 'draft-file', title: null },
      ]);
      expect(request.mock.calls.some(([config]) => config.url === 'processDocuments:uploadFiles')).toBe(false);
      expect(removeHeader).toHaveBeenCalledWith('X-Log-Company-Form-Documents');
    },
  );

  it('принимает сброс прямо на папку новой карточки ДТ, но не в её корень', async () => {
    const binding: ShipmentDocumentDraftBinding = {
      form: {} as ShipmentDocumentDraftBinding['form'],
      companyPath: () => ['company'],
      setTokens: vi.fn(),
    };
    render(<FormFolderUpload resource="shipments" shipmentDraft={binding} draftCompany="10" />);
    const folder = await screen.findByRole('button', { name: 'Менеджеры' });
    const dataTransfer = { items: [], types: ['Files'], files: [new File(['test'], 'Договор.txt')] };
    fireEvent.drop(screen.getByRole('region', { name: 'Список документов' }), { dataTransfer });
    expect(request).not.toHaveBeenCalledWith(expect.objectContaining({ url: 'processDocumentDrafts:stage' }));
    fireEvent.drop(folder, { dataTransfer });
    await waitFor(() => {
      const config = request.mock.calls.find(([call]) => call.url === 'processDocumentDrafts:stage')?.[0];
      expect(JSON.parse(config?.data.get('filePaths'))).toEqual(['Менеджеры/Договор.txt']);
      expect(config.params).toEqual({ resource: 'shipments', recordId: null, companyId: '10' });
    });
  });

  it.each(['только чтение', 'ошибка проверки'])(
    'позволяет очистить черновик после смены компании в ДТ, если доступно %s',
    async (mode) => {
      const setTokens = vi.fn();
      const binding = { form: {} as ShipmentDocumentDraftBinding['form'], companyPath: () => ['company'], setTokens };
      const requestDefault = request.getMockImplementation();
      request.mockImplementation(async (config) => {
        if (config.url === 'processDocumentDrafts:shipmentPermissions' && config.params.companyId === '20') {
          if (mode === 'ошибка проверки') throw new Error('offline');
          return { data: { data: { canRead: true, canWrite: false } } };
        }
        return requestDefault?.(config);
      });
      const { rerender } = render(<FormFolderUpload resource="shipments" shipmentDraft={binding} draftCompany="10" />);
      fireEvent.drop(await screen.findByRole('button', { name: 'Менеджеры' }), {
        dataTransfer: { items: [], types: ['Files'], files: [new File(['test'], 'Договор.txt')] },
      });
      await waitFor(() => expect(setTokens).toHaveBeenLastCalledWith(['batch']));
      rerender(<FormFolderUpload resource="shipments" shipmentDraft={binding} draftCompany="20" />);
      await screen.findByRole('alert');
      expect(setTokens).toHaveBeenLastCalledWith(['batch']);
      expect(screen.queryByRole('button', { name: 'Загрузить' })).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Очистить черновик' }));
      await waitFor(() => expect(setTokens).toHaveBeenLastCalledWith([]));
      expect(request).toHaveBeenCalledWith(
        expect.objectContaining({
          url: 'processDocumentDrafts:discard',
          data: { tokens: ['batch'] },
        }),
      );
    },
  );

  it('позволяет загрузку в новой ДТ, пока завершается запрос закрытого черновика', async () => {
    const first = {
      form: {} as ShipmentDocumentDraftBinding['form'],
      companyPath: () => ['company'],
      setTokens: vi.fn(),
    };
    const second = { ...first, setTokens: vi.fn() };
    const requestDefault = request.getMockImplementation();
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => {
      finish = resolve;
    });
    request.mockImplementation(async (config) => {
      if (config.url !== 'processDocumentDrafts:stage' || config.params.companyId !== '10')
        return requestDefault?.(config);
      await pending;
      return { data: { data: { token: 'old', files: [{ id: 'old', name: 'Менеджеры/Старый.txt', size: 4 }] } } };
    });
    const drop = async () =>
      fireEvent.drop(await screen.findByRole('button', { name: 'Менеджеры' }), {
        dataTransfer: { items: [], types: ['Files'], files: [new File(['test'], 'Договор.txt')] },
      });
    const { rerender } = render(<FormFolderUpload resource="shipments" shipmentDraft={first} draftCompany="10" />);
    await drop();
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith(expect.objectContaining({ url: 'processDocumentDrafts:stage' })),
    );
    rerender(<FormFolderUpload resource="shipments" shipmentDraft={second} draftCompany="20" />);
    await drop();
    await waitFor(() => expect(second.setTokens).toHaveBeenCalledWith(['batch']));
    await act(async () => finish());
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith(
        expect.objectContaining({
          url: 'processDocumentDrafts:discard',
          data: { tokens: ['old'] },
        }),
      ),
    );
    expect(second.setTokens).toHaveBeenLastCalledWith(['batch']);
    expect(first.setTokens).toHaveBeenLastCalledWith([]);
  });

  it('после сброса формы ТС игнорирует запоздалую ошибку и не снимает заголовок новой загрузки', async () => {
    const resource = new SingleRecordResource(new FlowContext()).setResourceName('transport_runs');
    resource.isNewRecord = true;
    const header = vi.spyOn(resource, 'addRequestHeader');
    const on = vi.fn();
    const form = { resource, model: { emitter: { on, off: vi.fn() } } };
    const requestDefault = request.getMockImplementation();
    let fail!: (error: Error) => void;
    const pending = new Promise<never>((_resolve, reject) => {
      fail = reject;
    });
    let count = 0;
    request.mockImplementation((config) =>
      config.url === 'processDocumentDrafts:stage' && ++count === 1 ? pending : requestDefault?.(config),
    );
    render(<FormFolderUpload resource="transport_runs" findForm={() => form as unknown as DocumentFormBinding} />);
    const list = await screen.findByRole('region', { name: 'Список документов' });
    const dataTransfer = { items: [], types: ['Files'], files: [new File(['test'], 'Договор.txt')] };
    fireEvent.drop(list, { dataTransfer });
    await waitFor(() => expect(count).toBe(1));
    const reset = on.mock.calls.find(([event]) => event === 'onFieldReset')?.[1];
    act(() => reset());
    fireEvent.drop(list, { dataTransfer });
    await waitFor(() => expect(header).toHaveBeenCalledWith('X-Log-Company-Form-Documents', 'batch'));
    await act(async () => fail(new Error('Ошибка предыдущего черновика')));
    expect(header).toHaveBeenLastCalledWith('X-Log-Company-Form-Documents', 'batch');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText('Договор.txt')).toBeVisible();
  });
});
