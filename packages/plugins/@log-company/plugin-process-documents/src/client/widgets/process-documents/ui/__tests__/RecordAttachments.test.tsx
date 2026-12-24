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
vi.mock('@nocobase/client', () => ({ useAPIClient: () => client, css: () => '' }));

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
    fireEvent.click(screen.getByRole('button', { name: '..' }));
    expect(screen.getByRole('button', { name: '2026' })).toBeTruthy();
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
        await waitFor(() => expect(form.queryByText('test.xlsx')).toBeNull());
        expect(view.getByRole('button', { name: 'test.xlsx' })).toBeVisible();
        expect(headers.get(FORM_DOCUMENT_REMOVALS_HEADER)).toBe(collection + ',7,documents:12');
        expect(request).not.toHaveBeenCalledWith(expect.objectContaining({ url: 'processDocuments:deleteAttachment' }));
      }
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
