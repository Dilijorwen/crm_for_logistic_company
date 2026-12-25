/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React from 'react';
import { Blob as NodeBlob } from 'node:buffer';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { utils, write } from 'xlsx';
import { FormFolderUpload, type DocumentFormBinding } from '../FormFolderUpload';
import { FORM_DOCUMENT_REMOVALS_HEADER } from '../../../../../contracts/processDocuments';
import { RecordAttachments } from '../RecordAttachments';
import { readDocumentPreview } from '../../model/documentPreview';

const { get, add, request, client } = vi.hoisted(() => {
  const get = vi.fn();
  const add = vi.fn();
  const request = vi.fn();
  return {
    get,
    add,
    request,
    client: { resource: vi.fn(() => ({ get, add })), request, app: { eventBus: new EventTarget() } },
  };
});
vi.mock('@nocobase/client', () => ({ Plugin: class {}, useAPIClient: () => client, css: () => '' }));

const fields = [{ name: 'documents', title: 'Документы', multiple: true, readOnly: false }];
const canUpdateField = async () => true;
const emptyField = { data: { data: { documents: [] }, meta: { allowedActions: { update: ['7'] } } } };

describe('Документы в карточке разрешения', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    request.mockImplementation(async ({ url }) => ({
      data: {
        data:
          url === 'processDocuments:attachmentPermissions'
            ? { canRead: true, canWrite: true, canDelete: true }
            : { id: '12' },
      },
    }));
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: (query: string) => ({
        matches: false,
        media: query,
        addListener: vi.fn(),
        removeListener: vi.fn(),
      }),
    });
  });

  it('не показывает загрузку мимо черновика даже при праве редактирования', async () => {
    get.mockResolvedValue(emptyField);
    const { container } = render(
      <RecordAttachments
        collection="permit_documents"
        recordId="7"
        dataSourceKey="main"
        fields={fields}
        canUpdateField={canUpdateField}
      />,
    );
    expect(await screen.findByText('Документов пока нет')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Загрузить файл' })).toBeNull();
    expect(container.querySelector('input[type=file]')).toBeNull();
  });

  it('displays the empty field without an upload action for a read-only record', async () => {
    get.mockResolvedValue({ data: { data: { documents: [] }, meta: { allowedActions: { update: [] } } } });
    render(
      <RecordAttachments
        collection="permit_documents"
        recordId="7"
        dataSourceKey="main"
        fields={fields}
        canUpdateField={canUpdateField}
      />,
    );
    expect(await screen.findByText('Документов пока нет')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Загрузить файл' })).toBeNull();
  });

  it('открывает сохранённую вложенность разрешительных документов', async () => {
    get.mockResolvedValue({
      data: {
        data: {
          documents: [
            { id: '1', title: 'Старый.pdf' },
            { id: '2', title: 'Сертификат.pdf', meta: { logCompanyDocumentFolders: ['Сертификаты', '2026'] } },
          ],
        },
      },
    });
    render(
      <RecordAttachments collection="permit_documents" recordId="7" dataSourceKey="main" fields={fields} readOnly />,
    );
    expect(await screen.findByRole('button', { name: 'Старый.pdf' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Сертификат.pdf' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Сертификаты' }));
    fireEvent.click(screen.getByRole('button', { name: '2026' }));
    expect(screen.getByRole('button', { name: 'Сертификат.pdf' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Старый.pdf' })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: '2026' }));
    expect(screen.queryByRole('button', { name: 'Сертификат.pdf' })).toBeNull();
    expect(screen.getByRole('button', { name: '2026' })).toHaveAttribute('aria-expanded', 'false');
    request.mockResolvedValueOnce({
      data: {
        filename: '2026.zip',
        root: { kind: 'folder', title: '2026', id: 'r', empty: true, children: [], canDownload: false },
      },
    });
    fireEvent.contextMenu(screen.getByRole('button', { name: '2026' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Скачать' }));
    await screen.findByText('2026.zip');
    expect(request).toHaveBeenLastCalledWith(
      expect.objectContaining({
        url: 'processDocuments:archiveContents',
        data: { path: ['permit:7', 'name:Сертификаты', 'name:2026'] },
      }),
    );
  });

  it('объединяет черновик с папкой разрешения по относительному пути без ID папки', async () => {
    const binding = {
      resource: {
        isNewRecord: false,
        getMeta: () => undefined,
        getFilterByTk: () => 7,
        getResourceName: () => 'permit_documents',
        on: vi.fn(),
        off: vi.fn(),
        addRequestHeader: vi.fn(),
        removeRequestHeader: vi.fn(),
      },
      model: { emitter: { on: vi.fn(), off: vi.fn() } },
    } as unknown as DocumentFormBinding;
    get.mockResolvedValue({
      data: {
        data: {
          documents: [
            { id: '12', title: 'Старый.pdf', size: 1024, meta: { logCompanyDocumentFolders: ['Приложения', '2026'] } },
          ],
        },
        meta: { allowedActions: { update: ['7'] } },
      },
    });
    render(
      <FormFolderUpload resource="permit_documents" findForm={() => binding}>
        <RecordAttachments
          collection="permit_documents"
          recordId={7}
          dataSourceKey="main"
          fields={fields}
          canUpdateField={canUpdateField}
        />
      </FormFolderUpload>,
    );
    const folder = await screen.findByRole('button', { name: 'Приложения' });
    fireEvent.click(folder);
    const year = screen.getByRole('button', { name: '2026' });
    request.mockResolvedValueOnce({
      data: { data: { token: 'batch', files: [{ id: 'new', name: 'Приложения/2026/Новый.pdf', size: 2048 }] } },
    });
    fireEvent.drop(year, { dataTransfer: { items: [], types: ['Files'], files: [new File(['test'], 'Новый.pdf')] } });
    await waitFor(() => expect(screen.getByText('+1')).toBeVisible());
    const staged = request.mock.calls.find(([config]) => config.url === 'processDocumentDrafts:stage')?.[0];
    expect(staged.params).toEqual({ resource: 'permit_documents', recordId: '7' });
    expect(JSON.parse(staged.data.get('filePaths'))).toEqual(['Приложения/2026/Новый.pdf']);
    expect(screen.queryByText('Новый.pdf')).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Приложения' })).toHaveLength(1);
    fireEvent.click(year);
    expect(screen.getByText('Старый.pdf')).toBeVisible();
    expect(screen.getByText('Новый.pdf')).toBeVisible();
    expect(screen.getByText('Черновик')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Действия: Старый.pdf' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Удалить' }));
    const dialog = await screen.findByRole('dialog', { name: 'Удалить файл «Старый.pdf»?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Удалить' }));
    expect(await screen.findByText('При сохранении добавится 1 файл, удалится 1 файл')).toBeVisible();
    fireEvent.click(folder);
    expect(screen.getByText('−1')).toBeVisible();
    expect(screen.getByText('+1')).toBeVisible();
    expect(screen.queryByText('Новый.pdf')).toBeNull();
  });

  it.each(['permit_documents', 'contracts'] as const)(
    'откладывает удаление в %s до сохранения и обновляет открытые подробности',
    async (collection) => {
      const headers = new Map<string, string>();
      let reset: () => void;
      let saved: () => void;
      const binding = {
        resource: {
          isNewRecord: false,
          getMeta: () => undefined,
          getFilterByTk: () => 7,
          getResourceName: () => collection,
          on: (event: string, callback: () => void) => {
            if (event === 'saved') saved = callback;
          },
          off: vi.fn(),
          addRequestHeader: (key: string, value: string) => headers.set(key, value),
          removeRequestHeader: (key: string) => headers.delete(key),
        },
        model: {
          emitter: {
            on: (event: string, callback: () => void) => {
              if (event === 'onFieldReset') reset = callback;
            },
            off: vi.fn(),
          },
        },
      } as unknown as DocumentFormBinding;
      get.mockResolvedValue({
        data: {
          data: { documents: [{ id: '12', title: 'test', extname: '.xlsx' }] },
          meta: { allowedActions: { update: ['7'] } },
        },
      });
      const details = render(
        <RecordAttachments collection={collection} recordId={7} dataSourceKey="main" fields={fields} readOnly />,
      );
      const view = within(details.container);
      await view.findByRole('button', { name: 'test.xlsx' });
      const editor = render(
        <FormFolderUpload resource={collection} findForm={() => binding}>
          <RecordAttachments
            collection={collection}
            recordId="7"
            dataSourceKey="main"
            fields={fields}
            canUpdateField={canUpdateField}
          />
        </FormFolderUpload>,
      );
      const form = within(editor.container);
      async function markForDeletion() {
        fireEvent.click(await form.findByRole('button', { name: 'Действия: test.xlsx' }));
        fireEvent.click(await screen.findByRole('menuitem', { name: 'Удалить' }));
        const confirmation = await screen.findByRole('dialog', { name: 'Удалить файл «test.xlsx»?' });
        expect(confirmation).toHaveTextContent('только после сохранения');
        fireEvent.click(within(confirmation).getByRole('button', { name: 'Удалить' }));
        expect(await form.findByText('К удалению')).toBeVisible();
        expect(form.getByText('test.xlsx')).toBeVisible();
        expect(form.getByText('При сохранении удалится 1 файл')).toBeVisible();
        expect(form.queryByRole('button', { name: 'Действия: test.xlsx' })).toBeNull();
        expect(view.getByRole('button', { name: 'test.xlsx' })).toBeVisible();
        expect(headers.get(FORM_DOCUMENT_REMOVALS_HEADER)).toBe(collection + ',7,documents:12');
        expect(request).not.toHaveBeenCalledWith(expect.objectContaining({ url: 'processDocuments:deleteAttachment' }));
      }
      await markForDeletion();
      fireEvent.click(form.getByRole('button', { name: 'Вернуть' }));
      expect(headers.has(FORM_DOCUMENT_REMOVALS_HEADER)).toBe(false);
      expect(form.queryByText('К удалению')).toBeNull();
      await markForDeletion();
      act(() => reset());
      expect(headers.has(FORM_DOCUMENT_REMOVALS_HEADER)).toBe(false);
      expect(await form.findByText('test.xlsx')).toBeVisible();
      await markForDeletion();
      get.mockResolvedValue(emptyField);
      act(() => saved());
      expect(headers.has(FORM_DOCUMENT_REMOVALS_HEADER)).toBe(false);
      expect(await view.findByText('Документов пока нет')).toBeVisible();
      expect(await form.findByText('Документов пока нет')).toBeVisible();
    },
  );

  it('opens unsupported files in the same dialog with a download action', async () => {
    get.mockResolvedValue({
      data: { data: { documents: [{ id: '12', title: 'архив.7z' }] }, meta: { allowedActions: { update: [] } } },
    });
    render(<RecordAttachments collection="permit_documents" recordId="7" dataSourceKey="main" fields={fields} />);
    fireEvent.click(await screen.findByRole('button', { name: 'архив.7z' }));
    expect(await screen.findByText('Для этого формата нет предпросмотра. Файл можно скачать.')).toBeTruthy();
    const dialog = screen.getByRole('dialog', { name: 'архив.7z' });
    expect(within(dialog).getByRole('button', { name: 'Скачать' })).toBeTruthy();
    expect(request).not.toHaveBeenCalledWith(expect.objectContaining({ url: 'attachments:create' }));
  });

  it.each(['our_companies', 'permit_documents', 'contracts'])(
    'offers a context menu for a read-only file in %s',
    async (collection) => {
      get.mockResolvedValue({
        data: {
          data: { documents: [{ id: '12', title: 'договор.pdf', size: 1024 }] },
          meta: { allowedActions: { update: [] } },
        },
      });
      render(<RecordAttachments collection={collection} recordId="7" dataSourceKey="main" fields={fields} />);
      const file = await screen.findByRole('button', { name: 'договор.pdf' });
      expect(screen.getByText('1.0 КБ')).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Действия: договор.pdf' })).toBeTruthy();
      fireEvent.contextMenu(file, { clientX: 20, clientY: 40 });
      expect(await screen.findByRole('menuitem', { name: 'Скачать' })).toBeTruthy();
      expect(screen.getByRole('menuitem', { name: 'Открыть' })).toBeTruthy();
      expect(screen.queryByRole('menuitem', { name: 'Удалить' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Загрузить файл' })).toBeNull();
    },
  );

  it.each(['xlsx', 'xls'] as const)('shows actual cell values from a private .%s attachment', async (bookType) => {
    const workbook = utils.book_new();
    utils.book_append_sheet(workbook, utils.aoa_to_sheet([['Номер инвойса', 'A-10']]), 'Реестр');
    const blob = new NodeBlob([write(workbook, { bookType, type: 'array' })]);
    await expect(readDocumentPreview(`Реестр.${bookType}`, blob as unknown as Blob)).resolves.toMatchObject({
      kind: 'table',
      sheets: [{ name: 'Реестр', rows: [['Номер инвойса', 'A-10']] }],
    });
    const fetchFile = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      blob: async () => blob,
    } as unknown as Response);
    try {
      get.mockResolvedValue({
        data: {
          data: {
            documents: [{ id: '12', title: 'Реестр', extname: `.${bookType}`, url: '/api/fileStorage:open?id=12' }],
          },
        },
      });
      render(<RecordAttachments collection="permit_documents" recordId="7" dataSourceKey="main" fields={fields} />);
      fireEvent.click(await screen.findByRole('button', { name: `Реестр.${bookType}` }, { timeout: 2500 }));
      expect(await screen.findByRole('cell', { name: 'Номер инвойса' }, { timeout: 5000 })).toBeTruthy();
      expect(screen.getByRole('table', { name: 'Реестр' })).toBeTruthy();
      expect(fetchFile.mock.calls[0][0]).toEqual(new URL('/api/fileStorage:open?id=12', window.location.origin));
      expect(get).toHaveBeenCalledTimes(2);
    } finally {
      fetchFile.mockRestore();
    }
  });
});
