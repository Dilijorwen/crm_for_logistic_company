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
import { describe, expect, it, vi } from 'vitest';
import type { DocumentRequestScope } from '../../../../entities/process-document';
import { DocumentsCatalogApi } from '../../../../entities/process-document';
import { CompanyFilesBlock } from '../CompanyFilesBlock';

const client = vi.hoisted(() => ({ request: vi.fn() }));
const archiveResponse = {
  data: {
    data: {
      root: { id: '1', title: 'Архив', kind: 'folder', children: [], canDownload: false },
      filename: 'Архив.zip',
    },
  },
};

async function checkArchive(path: string[]) {
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Скачать' }));
  await checkArchiveDialog(path);
}

async function checkArchiveDialog(path: string[]) {
  const dialog = within(await screen.findByRole('dialog', { name: 'Скачать' }));
  await dialog.findByText('Архив.zip');
  expect(client.request).toHaveBeenLastCalledWith(
    expect.objectContaining({ url: 'processDocuments:archiveContents', data: { path } }),
  );
  expect(dialog.getByRole('button', { name: /Скачать/ })).toBeDisabled();
  fireEvent.click(dialog.getByRole('button', { name: 'Отмена' }));
}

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
      runs: { id: '87', title: 'ТС №87' },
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
  it.each([false, true])('открывает ТС и поставку для просмотра (%s)', async (readOnly) => {
    client.request.mockImplementation(async ({ url }) => {
      if (url === 'processDocuments:sectionPermissions') return { data: { sections: { ved: true } } };
      if (url === 'processDocuments:catalogList')
        return {
          data: { data: [{ id: '10', title: 'Компания', visibleSections: ['contracts', 'ved'] }], meta: { total: 1 } },
        };
      throw new Error(url);
    });
    const folders = vi.spyOn(DocumentsCatalogApi.prototype, 'folders').mockResolvedValueOnce([
      {
        id: '2026',
        title: '2026',
        children: [
          {
            id: '2026-11',
            title: 'Ноябрь',
            children: [
              {
                id: 'process-1',
                title: 'Процесс №1',
                items: [{ id: '87', title: 'ТС №87 - А123ВС' }],
                cards: [{ id: '87', title: 'ДТ №1' }],
              },
            ],
          },
        ],
      },
    ]);
    render(<CompanyFilesBlock root={{ type: 'catalog' }} readOnly={readOnly} />);
    const company = await screen.findByRole('region', { name: 'Компания' });
    expect(within(company).queryByText('ВЭД')).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: /ВЭД/ }));
    fireEvent.click(await screen.findByRole('button', { name: '2026' }));
    fireEvent.click(screen.getByRole('button', { name: 'Ноябрь' }));
    expect(folders).toHaveBeenCalledWith('processes');
    fireEvent.click(screen.getByRole('button', { name: 'Процесс №1' }));
    expect(screen.getByRole('button', { name: 'ДТ №1' })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'ТС №87 - А123ВС' }));
    expect(screen.queryByText('ДТ №1')).toBeNull();
    expect(JSON.parse(screen.getByRole('status').textContent || '')).toEqual({ runId: '87' });
    expect(screen.queryByRole('button', { name: 'Загрузить' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Процесс №1' }));
    fireEvent.click(screen.getByRole('button', { name: 'ДТ №1' }));
    expect(screen.getByRole('status')).toHaveTextContent('{"shipmentId":"87"}');
    expect(screen.queryByRole('button', { name: 'Загрузить' })).toBeNull();
  });

  it('открывает из общего поиска папку ДТ без доступа к компаниям', async () => {
    const path = [
      { id: '2026', title: '2026' },
      { id: '2026-11', title: 'Ноябрь' },
      { id: 'process-7', title: 'Процесс №7' },
    ];
    const shipment = { id: '26', title: 'ДТ №1' };
    const run = { id: '48', title: 'ТС №8' };
    const nodes = [
      { type: 'ved' },
      ...path.map((folder) => ({ type: 'processGroup', folder })),
      { type: 'run', run },
      { type: 'shipment', shipment },
    ];
    client.request.mockImplementation(async ({ url, data }) => {
      if (url === 'processDocuments:sectionPermissions') return { data: { sections: { ved: true } } };
      if (url === 'processDocuments:catalogList') return { data: { data: [], meta: { total: 0 } } };
      if (url === 'processDocuments:catalogRunFolders' && data.processes)
        return {
          data: {
            folders: [
              {
                ...path[0],
                children: [{ ...path[1], children: [{ ...path[2], items: [{ ...run, cards: [shipment] }] }] }],
              },
            ],
          },
        };
      if (url === 'processDocuments:search')
        return { data: { data: [{ id: '88', title: 'Инвойс.pdf', nodes, folders: [], target: { kind: 'scoped' } }] } };
      throw new Error(url);
    });
    render(<CompanyFilesBlock root={{ type: 'catalog' }} />);
    await screen.findByRole('button', { name: '2026' });
    expect(screen.queryByRole('button', { name: 'Компании' })).toBeNull();
    fireEvent.change(screen.getByRole('textbox', { name: 'Поиск по файлам' }), { target: { value: 'инвойс' } });
    fireEvent.click(await screen.findByRole('button', { name: '2026 / Ноябрь / Процесс №7 / ТС №8 / ДТ №1' }));
    expect(await screen.findByText('{"shipmentId":"26"}')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'ТС №8' }));
    expect(screen.getByRole('button', { name: 'ДТ №1' })).toBeVisible();
  });

  it('группирует все страницы компаний, не сбрасывает папки и замечает новую компанию при возврате', async () => {
    const first = { id: '1', title: 'Восток', isActive: true, visibleSections: ['contracts'] };
    const second = { id: '2', title: 'Север', isActive: false, visibleSections: ['contracts'] };
    let added = false;
    client.request.mockImplementation(async ({ url, data }) => {
      if (url === 'processDocuments:sectionPermissions') return { data: { sections: {} } };
      if (url === 'processDocuments:catalogList') {
        const rows = [
          first,
          ...Array.from({ length: 24 }, (_, i) => ({ ...second, id: String(10 + i), title: 'Группа ' + i })),
          second,
        ];
        if (added) rows.push({ ...first, id: '3', title: 'Юг' });
        return { data: { data: rows.slice((data.page - 1) * 25, data.page * 25), meta: { total: rows.length } } };
      }
      throw new Error(url);
    });
    render(<CompanyFilesBlock root={{ type: 'catalog' }} />);
    const group = await screen.findByRole('button', { name: /Неактивные компании/ });
    expect(group).toHaveTextContent('25');
    expect(screen.queryByText('Север')).toBeNull();
    expect(screen.getAllByRole('textbox', { name: 'Поиск по файлам' })).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Контракты' }));
    fireEvent.click(screen.getByRole('button', { name: 'Восток' }));
    expect(screen.getByText('Действующий')).not.toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Восток' }));
    expect(screen.getByText('Действующий')).toBeVisible();
    fireEvent.click(group);
    expect(screen.getByText('Север')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Развернуть Восток' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Скачать документы компании Восток' })).toBeVisible();
    expect(screen.queryByRole('button', { name: /Действия компании:/ })).toBeNull();
    added = true;
    fireEvent.focus(window);
    expect(await screen.findByText('Юг')).toBeVisible();
    expect(screen.getByText('Действующий')).toBeVisible();
  });

  it.each(['ПКМ', 'кнопки'])(
    'открывает скачивание компании и системной подпапки через %s без права управления',
    async (trigger) => {
      const company = { id: '17', title: 'Восток', visibleSections: ['contracts'] };
      client.request.mockImplementation(async ({ url }) => {
        if (url === 'processDocuments:sectionPermissions') return { data: { sections: {} } };
        if (url === 'processDocuments:catalogList') return { data: { data: [company], meta: { total: 1 } } };
        if (url === 'processDocuments:archiveContents') return archiveResponse;
        throw new Error(url);
      });
      render(<CompanyFilesBlock root={{ type: 'catalog' }} readOnly />);
      fireEvent.click(await screen.findByRole('button', { name: 'Контракты' }));
      if (trigger === 'ПКМ') fireEvent.contextMenu(screen.getByText('Действующий'));
      else fireEvent.click(screen.getByRole('button', { name: 'Действия: Действующий' }));
      await checkArchive(['company:17', 'contracts:17', 'contractStatus:true']);
      if (trigger === 'ПКМ') {
        fireEvent.contextMenu(screen.getByText('Восток'));
        await checkArchive(['company:17']);
      } else {
        fireEvent.click(screen.getByRole('button', { name: 'Скачать документы компании Восток' }));
        await checkArchiveDialog(['company:17']);
      }
      expect(screen.getByText('Действующий')).toBeVisible();
    },
  );

  it('скачивает найденную папку по пути выбранной компании, сохраняя запрет скачивания файла', async () => {
    const company = { id: '19', title: 'Восток', visibleSections: ['contracts'] };
    const nodes = [{ type: 'company', company }];
    const folders = [
      { id: '8', title: 'Отчёты' },
      { id: '9', title: 'Акты' },
    ];
    client.request.mockImplementation(async ({ url }) => {
      if (url === 'processDocuments:sectionPermissions') return { data: { sections: {} } };
      if (url === 'processDocuments:catalogList') return { data: { data: [company], meta: { total: 1 } } };
      if (url === 'processDocuments:archiveContents') return archiveResponse;
      if (url === 'processDocuments:search')
        return {
          data: {
            data: [
              { id: '9', title: 'Акты', nodes, folders, canDownload: false, target: { kind: 'folder' } },
              { id: '10', title: 'Акт.pdf', nodes, folders, canDownload: false, target: { kind: 'scoped' } },
            ],
          },
        };
      throw new Error(url);
    });
    render(<CompanyFilesBlock root={{ type: 'catalog' }} />);
    fireEvent.change(screen.getByRole('textbox', { name: 'Поиск по файлам' }), { target: { value: 'акт' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Действия: Акты' }));
    await checkArchive(['company:19', 'folder:8', 'folder:9']);
    fireEvent.click(screen.getByRole('button', { name: 'Окна компаний' }));
    fireEvent.click(screen.getByRole('button', { name: 'Скачать документы компании Восток' }));
    await checkArchiveDialog(['company:19']);
    fireEvent.contextMenu(screen.getByText('Акт.pdf'));
    await screen.findByRole('menuitem', { name: 'Открыть папку' });
    expect(screen.queryByRole('menuitem', { name: 'Скачать' })).toBeNull();
  });

  it('находит документы свёрнутых компаний, меняет вид и возвращается к отфильтрованной выдаче', async () => {
    const first = { id: '1', title: 'Восток', isActive: true, visibleSections: ['contracts'] };
    const second = { id: '2', title: 'Север', isActive: false, visibleSections: ['contracts'] };
    const location = (company: typeof first) => ({
      nodes: [
        { type: 'company', company },
        { type: 'contracts', company },
      ],
      folders: [],
      target: { kind: 'scoped' },
    });
    client.request.mockImplementation(async ({ url }) => {
      if (url === 'processDocuments:sectionPermissions') return { data: { sections: {} } };
      if (url === 'processDocuments:catalogList') return { data: { data: [first, second], meta: { total: 2 } } };
      if (url === 'processDocuments:search')
        return {
          data: { data: [{ id: '4', title: 'Договор.pdf', ...location(first), otherCompanies: [location(second)] }] },
        };
      throw new Error(url);
    });
    render(<CompanyFilesBlock root={{ type: 'catalog' }} />);
    const input = screen.getByRole('textbox', { name: 'Поиск по файлам' });
    fireEvent.change(input, { target: { value: 'договор' } });
    const results = within(await screen.findByRole('region', { name: 'Результаты поиска' }));
    expect(await results.findByText('Неактивная')).toBeVisible();
    expect(results.getAllByText('Договор.pdf')).toHaveLength(2);
    fireEvent.click(results.getByRole('button', { name: 'Неактивные' }));
    fireEvent.click(results.getByRole('button', { name: 'Окна компаний' }));
    expect(results.queryByText('Восток')).toBeNull();
    expect(results.getByText('Север')).toBeVisible();
    fireEvent.click(results.getByRole('button', { name: 'Контракты' }));
    expect(await screen.findByText('Действующий')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'К результатам поиска' }));
    expect(results.getByRole('button', { name: 'Неактивные' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(input).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Восток' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Север' })).toBeNull();
  });

  it('открывает скачивание найденной подпапки в отдельном блоке компании', async () => {
    const company = { id: '18', title: 'Восток' };
    const folder = { id: '14', title: 'Отчёты' };
    client.request.mockImplementation(async ({ url }) => {
      if (url === 'processDocuments:archiveContents') return archiveResponse;
      if (url === 'processDocuments:search')
        return {
          data: {
            data: [
              {
                ...folder,
                nodes: [{ type: 'company', company }],
                folders: [folder],
                target: { kind: 'folder' },
                canDownload: false,
              },
            ],
          },
        };
      return { data: { data: { sections: { company: true } } } };
    });
    render(<CompanyFilesBlock root={{ type: 'company', company }} />);
    fireEvent.change(screen.getByRole('textbox', { name: 'Поиск по файлам' }), { target: { value: 'отч' } });
    fireEvent.contextMenu(await screen.findByText('Отчёты'));
    expect(client.request).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'processDocuments:search',
        data: expect.objectContaining({ includeFolders: true, path: ['company:18'] }),
      }),
    );
    await checkArchive(['company:18', 'folder:14']);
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
    await waitFor(() => expect(search).toHaveValue(''));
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
