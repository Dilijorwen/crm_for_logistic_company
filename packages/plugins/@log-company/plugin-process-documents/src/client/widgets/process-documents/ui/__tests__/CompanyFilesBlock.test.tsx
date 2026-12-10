/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

// @vitest-environment jsdom

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { DocumentRequestScope } from '../../../../entities/process-document';
import { DocumentsCatalogApi } from '../../../../entities/process-document';
import { CompanyFilesBlock } from '../CompanyFilesBlock';

const client = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('@nocobase/client', () => ({ useAPIClient: () => client, css: () => '' }));
vi.mock('../DocumentsCatalogList', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../DocumentsCatalogList')>()),
  DocumentsCatalogList: ({
    query,
    open,
  }: {
    query: { kind: string };
    open: (item: { id: string; title: string }) => void;
  }) => {
    const results: Record<string, { id: string; title: string; attachmentOwnerId?: string }> = {
      runs: { id: '87', title: 'Рейс №87' },
      shipments: { id: '42', title: 'Поставка №1042' },
      permitAttachments: { id: '90', title: 'ДС.pdf', attachmentOwnerId: '51' },
      contractAttachments: { id: '92', title: 'Контракт.pdf' },
    };
    const item = results[query.kind];
    return item ? (
      <button type="button" onClick={() => open(item)}>
        {item.title}
      </button>
    ) : null;
  },
}));
vi.mock('../ScopedDocuments', () => ({
  ScopedDocuments: ({
    children,
    extraFolders,
    requestScope,
    readOnly,
  }: {
    children?: React.ReactNode;
    extraFolders?: Array<{ id: string; title: string; open(): void }>;
    requestScope: DocumentRequestScope;
    readOnly: boolean;
  }) => (
    <>
      <output>{JSON.stringify(requestScope)}</output>
      {!readOnly && <button type="button">Загрузить</button>}
      {extraFolders?.map((folder) => (
        <button key={folder.id} type="button" onClick={folder.open}>
          {folder.title}
        </button>
      ))}
      {children}
    </>
  ),
}));

describe('Действия с документами из общего файлового менеджера', () => {
  it.each([false, true])('открывает рейс и поставку для просмотра (%s)', async (readOnly) => {
    client.request.mockResolvedValue({
      data: { data: { sections: { company: true, corporate: true, permits: true, ved: true } } },
    });
    vi.spyOn(DocumentsCatalogApi.prototype, 'folders').mockResolvedValueOnce([
      {
        id: '2026',
        title: '2026',
        children: [{ id: '2026-11', title: 'Ноябрь', items: [{ id: '87', title: 'Рейс №87 - А123ВС' }] }],
      },
    ]);
    render(
      <CompanyFilesBlock root={{ type: 'company', company: { id: '10', title: 'Компания' } }} readOnly={readOnly} />,
    );

    fireEvent.click(await screen.findByRole('button', { name: /ВЭД/ }));
    fireEvent.click(await screen.findByRole('button', { name: '2026' }));
    fireEvent.click(screen.getByRole('button', { name: 'Ноябрь' }));
    fireEvent.click(screen.getByRole('button', { name: 'Рейс №87 - А123ВС' }));
    expect(JSON.parse(screen.getByRole('status').textContent || '')).toEqual({ companyId: '10', runId: '87' });
    expect(screen.queryByRole('button', { name: 'Загрузить' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Поставка №1042' }));
    expect(screen.getByRole('status')).toHaveTextContent('{"shipmentId":"42"}');
    expect(screen.queryByRole('button', { name: 'Загрузить' })).toBeNull();
  });

  it('ищет в текущей компании и открывает папку результата', async () => {
    client.request.mockImplementation(async ({ url }) => {
      if (url === 'processDocuments:search') {
        return {
          data: {
            data: [
              {
                id: '90',
                title: 'Устав.pdf',
                nodes: [{ type: 'company', company: { id: '10', title: 'Компания' } }],
                folders: [{ id: '21', title: 'Учредительные документы' }],
                target: { kind: 'scoped' },
              },
            ],
            meta: {},
          },
        };
      }
      return { data: { data: { sections: { company: true } } } };
    });
    render(<CompanyFilesBlock root={{ type: 'company', company: { id: '10', title: 'Компания' } }} />);
    const search = screen.getByRole('textbox', { name: 'Поиск по файлам' });
    fireEvent.change(search, { target: { value: 'устав' } });

    expect(await screen.findByRole('button', { name: 'Устав.pdf' })).toBeVisible();
    expect(client.request).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'processDocuments:search',
        data: expect.objectContaining({ query: 'устав', path: ['company:10'] }),
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Компания / Учредительные документы' }));
    expect(search).toHaveValue('');
    fireEvent.keyDown(search, { key: 'Escape' });
    expect(search).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Устав.pdf' })).toBeNull();
  });

  it('оставляет вход в права для администратора при закрытых разделах компании', async () => {
    client.request.mockResolvedValue({ data: { sections: {}, canManageAccess: true } });
    render(<CompanyFilesBlock root={{ type: 'company', company: { id: '10', title: 'Компания' } }} />);
    expect(await screen.findByRole('button', { name: /Права на документы/ })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Контракты' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Загрузить' })).toBeNull();
  });

  it('показывает загрузку сразу в компании и скрывает разделы без права просмотра', async () => {
    client.request.mockResolvedValue({
      data: { data: { sections: { company: true, corporate: true, permits: false, ved: false } } },
    });
    render(<CompanyFilesBlock root={{ type: 'company', company: { id: '10', title: 'Компания' } }} />);
    expect(await screen.findByRole('button', { name: 'Загрузить' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Учредительные документы' })).toBeNull();
    expect(screen.queryByText('Документы из карточки компании')).toBeNull();
    expect(screen.queryByRole('button', { name: 'ВЭД' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Разрешительные документы' })).toBeNull();
  });

  it.each(['папка', 'поиск'])(
    'передаёт компанию и владельца при предпросмотре разрешительного файла (%s)',
    async (mode) => {
      client.request.mockClear();
      const company = { id: '10', title: 'Компания' };
      const folder = { id: '5', title: '5', attachments: ['51'] };
      client.request.mockImplementation(async ({ url }) => {
        if (url === 'processDocuments:search')
          return {
            data: {
              data: [
                {
                  id: '90',
                  title: 'ДС.pdf',
                  nodes: [
                    { type: 'company', company },
                    { type: 'permits', company },
                    { type: 'permitGroup', company, folder },
                  ],
                  folders: [],
                  target: { kind: 'attachment', collection: 'permit_documents', ownerId: '51' },
                },
              ],
            },
          };
        if (url === 'processDocuments:openPermitCatalogFile') return { data: new Blob(['PDF']) };
        if (url === 'processDocuments:sectionPermissions')
          return { data: { sections: { permits: true, company: true } } };
        throw new Error('В этом сценарии разрешены только запросы файлового менеджера.');
      });
      render(
        <CompanyFilesBlock
          root={mode === 'поиск' ? { type: 'company', company } : { type: 'permitGroup', company, folder }}
        />,
      );
      if (mode === 'поиск')
        fireEvent.change(screen.getByRole('textbox', { name: 'Поиск по файлам' }), { target: { value: 'ДС' } });
      fireEvent.click(await screen.findByRole('button', { name: 'ДС.pdf' }));
      await waitFor(() =>
        expect(client.request).toHaveBeenCalledWith(
          expect.objectContaining({
            url: 'processDocuments:openPermitCatalogFile',
            data: { companyId: '10', permitId: '51', attachmentId: '90' },
            responseType: 'blob',
          }),
        ),
      );
    },
  );

  it.each(['папка', 'поиск'])(
    'открывает основной документ контракта в пределах выбранной компании (%s)',
    async (mode) => {
      client.request.mockClear();
      const company = { id: '20', title: 'Компания' };
      const contract = { id: '17', title: 'Контракт №17' };
      client.request.mockImplementation(async ({ url }) => {
        if (url === 'processDocuments:search')
          return {
            data: {
              data: [
                {
                  id: '92',
                  title: 'Контракт.pdf',
                  nodes: [
                    { type: 'company', company },
                    { type: 'contracts', company },
                    { type: 'contract', company, contract },
                  ],
                  folders: [],
                  target: { kind: 'attachment', collection: 'contracts', ownerId: contract.id },
                },
              ],
            },
          };
        if (url === 'processDocuments:sectionPermissions') return { data: { sections: { contracts: true } } };
        if (url === 'processDocuments:openCatalogAttachment') return { data: new Blob(['PDF']) };
        throw new Error('В этом сценарии разрешены только запросы файлового менеджера.');
      });
      render(
        <CompanyFilesBlock
          root={mode === 'поиск' ? { type: 'company', company } : { type: 'contract', company, contract }}
        />,
      );
      if (mode === 'поиск')
        fireEvent.change(screen.getByRole('textbox', { name: 'Поиск по файлам' }), { target: { value: 'Контракт' } });
      fireEvent.click(await screen.findByRole('button', { name: 'Контракт.pdf' }));
      await waitFor(() =>
        expect(client.request).toHaveBeenCalledWith(
          expect.objectContaining({
            url: 'processDocuments:openCatalogAttachment',
            data: { companyId: '20', contractId: '17', attachmentId: '92' },
            responseType: 'blob',
          }),
        ),
      );
    },
  );

  it.each([false, true])('открывает разрешительные обычным файловым блоком (%s)', async (readOnly) => {
    vi.spyOn(DocumentsCatalogApi.prototype, 'folders').mockResolvedValueOnce([{ id: 'active', title: 'Действителен' }]);
    render(
      <CompanyFilesBlock root={{ type: 'permits', company: { id: '10', title: 'Компания' } }} readOnly={readOnly} />,
    );
    expect(screen.getByRole('status')).toHaveTextContent('{"companyId":"10","companyArea":"permits"}');
    expect(await screen.findByRole('button', { name: 'Действителен' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Загрузить' })).toBeNull();
  });
});
