/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

// @vitest-environment jsdom

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DocumentsCatalogApi, ProcessDocumentsApi } from '../../../../entities/process-document';
import { CompanyFilesBlock } from '../CompanyFilesBlock';
import { catalogAttachmentsChanged } from '../../model/formDocumentDraft';

const client = vi.hoisted(() => ({
  request: vi.fn(),
  auth: { role: 'operator' },
  app: { eventBus: new EventTarget(), getComponent: vi.fn() },
}));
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

vi.mock('@nocobase/client', () => ({ Plugin: class {}, useAPIClient: () => client, css: () => '' }));

const empty = {
  files: [],
  folders: [],
  breadcrumbs: [],
  permissions: { canWrite: false, canDelete: false },
};

beforeEach(() => {
  client.app.getComponent.mockReset();
  client.request.mockReset();
  client.auth.role = 'operator';
  vi.spyOn(window, 'open').mockReturnValue(null);
  vi.spyOn(DocumentsCatalogApi.prototype, 'companySizes').mockResolvedValue({});
  vi.spyOn(ProcessDocumentsApi.prototype, 'list').mockResolvedValue(empty);
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: (query: string) => ({ matches: false, media: query, addListener: vi.fn(), removeListener: vi.fn() }),
  });
});

describe('Действия с документами из общего файлового менеджера', () => {
  it('при смене роли сбрасывает раскрытые ветки и проверяет доступ заново', async () => {
    const company = { id: '18', title: 'Восток', visibleSections: ['contracts'] };
    client.request.mockImplementation(async ({ url }) => {
      if (url === 'processDocuments:sectionPermissions') return { data: { sections: {} } };
      if (url === 'processDocuments:catalogList') {
        const rows = client.auth.role === 'operator' ? [company] : [{ ...company, visibleSections: ['permits'] }];
        return { data: { data: rows, meta: { total: 1 } } };
      }
      throw new Error(url);
    });
    const view = render(<CompanyFilesBlock root={{ type: 'catalog' }} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Контракты' }));
    expect(screen.getByText('Действующий')).toBeVisible();
    client.auth.role = 'reader';
    view.rerender(<CompanyFilesBlock root={{ type: 'catalog' }} />);
    expect(screen.queryByText('Действующий')).toBeNull();
    expect(await screen.findByRole('button', { name: 'Разрешительные документы' })).toBeVisible();
    expect(screen.queryByText('Контракты')).toBeNull();
  });
  it.each([false, true])('открывает ТС и поставку для просмотра (%s)', async (readOnly) => {
    vi.mocked(ProcessDocumentsApi.prototype.list).mockImplementation(async (scope) => ({
      ...empty,
      files: [{ id: '51', title: 'runId' in scope ? 'ТС.pdf' : 'ДТ.pdf' }],
    }));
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
                items: [{ id: '87', title: 'ТС №87 - А123ВС', updatedAt: '2026-11-18T09:30:00' }],
                cards: [{ id: '87', title: 'ДТ №1', updatedAt: '2026-11-19T13:40:00' }],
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
    expect(screen.getByText('18.11.2026 09:30')).toBeVisible();
    expect(screen.getByText('19.11.2026 13:40')).toBeVisible();
    expect(screen.getByText('ДТ №1').closest('.process-documents-row')).toHaveTextContent('Система');
    expect(screen.getByRole('button', { name: 'ДТ №1' })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'ТС №87 - А123ВС' }));
    expect(await screen.findByText('ТС.pdf')).toBeVisible();
    expect(ProcessDocumentsApi.prototype.list).toHaveBeenCalledWith({ runId: '87' }, null);
    expect(screen.getByRole('button', { name: 'ДТ №1' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Загрузить' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'ДТ №1' }));
    expect(await screen.findByText('ДТ.pdf')).toBeVisible();
    expect(ProcessDocumentsApi.prototype.list).toHaveBeenCalledWith({ shipmentId: '87' }, null);
    expect(screen.getByText('ТС.pdf')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'ТС №87 - А123ВС' }));
    expect(screen.queryByText('ТС.pdf')).toBeNull();
    expect(screen.getByText('ДТ.pdf')).toBeVisible();
    expect(folders).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Загрузить' })).toBeNull();
  });

  it('открывает список ВЭД без второй шапки и оставляет скачивание всего раздела у поиска', async () => {
    client.request.mockImplementation(async ({ url }) => {
      if (url === 'processDocuments:sectionPermissions') return { data: { sections: { ved: true } } };
      if (url === 'processDocuments:catalogList')
        return { data: { data: [{ id: '10', title: 'Восток', visibleSections: ['contracts'] }], meta: { total: 1 } } };
      if (url === 'processDocuments:catalogRunFolders') return { data: { folders: [{ id: '2026', title: '2026' }] } };
      if (url === 'processDocuments:archiveContents') return archiveResponse;
      if (url === 'processDocuments:search') return { data: { data: [] } };
      throw new Error(url);
    });
    render(<CompanyFilesBlock root={{ type: 'catalog' }} />);
    const download = () => screen.queryByRole('button', { name: 'Скачать документы ВЭД' });
    const ved = await screen.findByRole('button', { name: 'ВЭД' });
    expect(screen.queryByText('Файлы')).toBeNull();
    expect(download()).toBeNull();
    fireEvent.click(ved);
    const area = screen.getByRole('region', { name: 'ВЭД' });
    expect(await within(area).findByRole('button', { name: '2026' })).toBeVisible();
    expect(area).not.toHaveClass('company-window');
    expect(area).not.toHaveTextContent('Документы ВЭД');
    expect(within(area).queryByRole('button', { name: 'Скачать документы ВЭД' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Скачать документы ВЭД' }));
    await checkArchiveDialog(['ved']);
    fireEvent.change(screen.getByRole('textbox', { name: 'Поиск по файлам' }), { target: { value: 'Скан' } });
    expect(download()).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Компании' }));
    expect(download()).toBeNull();
    expect(screen.getByRole('button', { name: 'Восток' })).toBeVisible();
  });

  it('после отзыва ВЭД у одной компании не показывает её открытую ветку при возврате из компаний', async () => {
    let revoked = false;
    client.request.mockImplementation(async ({ url }) => {
      if (url === 'processDocuments:sectionPermissions') return { data: { sections: {} } };
      if (url === 'processDocuments:catalogList') {
        const rows = [
          { id: '1', title: 'Восток', visibleSections: revoked ? ['contracts'] : ['contracts', 'ved'] },
          { id: '2', title: 'Север', visibleSections: ['contracts', 'ved'] },
        ];
        return { data: { data: rows, meta: { total: rows.length } } };
      }
      if (url === 'processDocuments:catalogRunFolders') {
        const east = { id: '1', title: 'Процесс Востока', items: [{ id: '87', title: 'ТС №87' }] };
        const north = { id: '2', title: 'Процесс Севера' };
        return { data: { folders: revoked ? [north] : [east, north] } };
      }
      throw new Error(url);
    });
    vi.mocked(ProcessDocumentsApi.prototype.list).mockResolvedValue({
      ...empty,
      files: [{ id: '51', title: 'Документ Востока.pdf' }],
    });
    render(<CompanyFilesBlock root={{ type: 'catalog' }} />);
    fireEvent.click(await screen.findByRole('button', { name: 'ВЭД' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Процесс Востока' }));
    fireEvent.click(screen.getByRole('button', { name: 'ТС №87' }));
    expect(await screen.findByText('Документ Востока.pdf')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Компании' }));
    await act(async () => {
      fireEvent.focus(window);
    });
    expect(screen.getByText('Документ Востока.pdf')).not.toBeVisible();
    revoked = true;
    await act(async () => {
      fireEvent.focus(window);
    });
    fireEvent.click(screen.getByRole('button', { name: 'ВЭД' }));
    expect(await screen.findByRole('button', { name: 'Процесс Севера' })).toBeVisible();
    expect(screen.queryByText('Документ Востока.pdf')).toBeNull();
    expect(screen.queryByText('Процесс Востока')).toBeNull();
  });

  it('при отзыве одного процесса обновляет открытое дерево и общий поиск, даже если набор компаний прежний', async () => {
    let revoked = false;
    const east = { id: '1', title: 'Процесс Востока', items: [{ id: '87', title: 'ТС №87' }] };
    const north = { id: '2', title: 'Процесс Севера' };
    const nodes = [{ type: 'ved' }, { type: 'processGroup', folder: east }, { type: 'run', run: east.items[0] }];
    const hit = { id: '51', title: 'Инвойс.pdf', nodes, folders: [], target: { kind: 'scoped' } };
    client.request.mockImplementation(async ({ url }) => {
      if (url === 'processDocuments:sectionPermissions')
        return { data: { sections: { ved: true }, accessRevision: revoked ? 'second' : 'first' } };
      if (url === 'processDocuments:catalogList')
        return {
          data: { data: [{ id: '1', title: 'Восток', visibleSections: ['contracts', 'ved'] }], meta: { total: 1 } },
        };
      if (url === 'processDocuments:catalogRunFolders') return { data: { folders: revoked ? [north] : [east, north] } };
      if (url === 'processDocuments:search') return { data: { data: revoked ? [] : [hit] } };
      throw new Error(url);
    });
    vi.mocked(ProcessDocumentsApi.prototype.list).mockResolvedValue({
      ...empty,
      files: [{ id: '51', title: 'Инвойс.pdf' }],
    });
    render(<CompanyFilesBlock root={{ type: 'catalog' }} />);
    fireEvent.click(await screen.findByRole('button', { name: 'ВЭД' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Процесс Востока' }));
    fireEvent.click(screen.getByRole('button', { name: 'ТС №87' }));
    expect(await screen.findByText('Инвойс.pdf')).toBeVisible();
    await act(async () => {
      fireEvent.focus(window);
    });
    expect(screen.getByText('Инвойс.pdf')).toBeVisible();
    fireEvent.change(screen.getByRole('textbox', { name: 'Поиск по файлам' }), { target: { value: 'инвойс' } });
    expect(await screen.findByRole('group', { name: 'Путь к «Инвойс.pdf»' })).toBeVisible();
    revoked = true;
    await act(async () => {
      fireEvent.focus(window);
    });
    expect(screen.queryByRole('group', { name: 'Путь к «Инвойс.pdf»' })).toBeNull();
    expect(await screen.findByText('Ничего не найдено')).toBeVisible();
    expect(screen.queryByText('Инвойс.pdf')).toBeNull();
    fireEvent.change(screen.getByRole('textbox', { name: 'Поиск по файлам' }), { target: { value: '' } });
    expect(await screen.findByRole('button', { name: 'Процесс Севера' })).toBeVisible();
    expect(screen.queryByText('Процесс Востока')).toBeNull();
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
    const trail = within(await screen.findByRole('group', { name: 'Путь к «Инвойс.pdf»' }));
    expect(trail.getAllByRole('button').map((button) => button.textContent)).toEqual([
      'ВЭД',
      '2026',
      'Ноябрь',
      'Процесс №7',
      'ТС №8',
      'ДТ №1',
    ]);
    fireEvent.click(trail.getByRole('button', { name: 'Процесс №7' }));
    expect(await screen.findByRole('button', { name: 'Процесс №7', expanded: true })).toBeVisible();
    expect(screen.getByRole('button', { name: 'ТС №8', expanded: false })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'ДТ №1' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'К результатам поиска' }));
    fireEvent.click(trail.getByRole('button', { name: 'ДТ №1' }));
    expect(await screen.findByRole('button', { name: 'ДТ №1', expanded: true })).toBeVisible();
    expect(ProcessDocumentsApi.prototype.list).toHaveBeenCalledWith({ shipmentId: '26' }, null);
    expect(screen.getByRole('button', { name: 'ТС №8' })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('button', { name: 'Процесс №7' })).toHaveAttribute('aria-expanded', 'true');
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
    const path = within(await screen.findByRole('group', { name: 'Путь к «Акты»' }));
    expect(path.getAllByRole('button').map((button) => button.textContent)).toEqual(['Компании', 'Восток', 'Отчёты']);
    fireEvent.click(screen.getByRole('button', { name: 'Действия: Акты' }));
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
    expect(results.queryByText('Активная')).toBeNull();
    expect(results.getByText('Полный путь')).toBeVisible();
    expect(results.queryByText('Раздел или компания')).toBeNull();
    const trails = results.getAllByRole('group', { name: 'Путь к «Договор.pdf»' });
    expect(
      trails.map((trail) =>
        within(trail)
          .getAllByRole('button')
          .map((b) => b.textContent),
      ),
    ).toEqual([
      ['Компании', 'Восток', 'Контракты'],
      ['Компании', 'Север', 'Контракты'],
    ]);
    expect(within(trails[1]).getByText('Неактивная')).toBeVisible();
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

  it('открывает указанный уровень общего пути, в том числе компанию и список компаний', async () => {
    const company = { id: '18', title: 'Восток', visibleSections: ['company'] };
    const folders = [
      { id: '8', title: 'Отчёты' },
      { id: '9', title: 'Акты' },
    ];
    const hit = {
      id: '21',
      title: 'Акт.pdf',
      nodes: [{ type: 'company', company }],
      folders,
      target: { kind: 'scoped' },
    };
    client.request.mockImplementation(async ({ url }) => {
      if (url === 'processDocuments:sectionPermissions') return { data: { sections: { company: true } } };
      if (url === 'processDocuments:catalogList') return { data: { data: [company], meta: { total: 1 } } };
      if (url === 'processDocuments:search') return { data: { data: [hit] } };
      throw new Error(url);
    });
    vi.mocked(ProcessDocumentsApi.prototype.list).mockImplementation(async (_, id) => {
      const depth = folders.findIndex((folder) => folder.id === id) + 1;
      return {
        ...empty,
        breadcrumbs: folders.slice(0, depth),
        folders: folders.slice(depth, depth + 1),
        files: depth === 2 ? [{ id: '21', title: 'Акт.pdf' }] : [],
      };
    });
    render(<CompanyFilesBlock root={{ type: 'catalog' }} />);
    const input = screen.getByRole('textbox', { name: 'Поиск по файлам' });
    fireEvent.change(input, { target: { value: 'акт' } });
    const trail = within(await screen.findByRole('group', { name: 'Путь к «Акт.pdf»' }));
    expect(trail.getAllByRole('button').map((b) => b.textContent)).toEqual(['Компании', 'Восток', 'Отчёты', 'Акты']);
    function back() {
      fireEvent.click(screen.getByRole('button', { name: 'К результатам поиска' }));
      expect(input).toHaveValue('акт');
    }
    fireEvent.click(trail.getByRole('button', { name: 'Отчёты' }));
    expect(await screen.findByRole('button', { name: 'Акты', expanded: false })).toBeVisible();
    back();
    fireEvent.click(trail.getByRole('button', { name: 'Акты' }));
    expect(await screen.findByRole('button', { name: 'Акты', expanded: true })).toBeVisible();
    expect(await screen.findByRole('button', { name: 'Акт.pdf' })).toBeVisible();
    back();
    fireEvent.click(trail.getByRole('button', { name: 'Восток' }));
    expect(await screen.findByRole('button', { name: 'Отчёты', expanded: false })).toBeVisible();
    back();
    fireEvent.click(trail.getByRole('button', { name: 'Компании' }));
    expect(await screen.findByRole('button', { name: 'Активные компании 1' })).toBeVisible();
    back();
  });

  it('ищет в текущей компании и открывает папку результата', async () => {
    const folders = [
      { id: '18', title: 'По запросу' },
      { id: '21', title: 'Учредительные документы' },
    ];
    vi.mocked(ProcessDocumentsApi.prototype.list).mockImplementation(async (_, folderId) => {
      const depth = folders.findIndex(({ id }) => id === folderId) + 1;
      return {
        ...empty,
        breadcrumbs: folders.slice(0, depth),
        folders: folders.slice(depth, depth + 1),
        files: depth === folders.length ? [{ id: '90', title: 'Устав.pdf' }] : [],
      };
    });
    client.request.mockImplementation(async ({ url }) => {
      if (url === 'processDocuments:search') {
        return {
          data: {
            data: [
              {
                id: '90',
                title: 'Устав.pdf',
                nodes: [{ type: 'company', company: { id: '10', title: 'Компания' } }],
                folders,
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
    fireEvent.click(screen.getByRole('button', { name: 'Компания / По запросу / Учредительные документы' }));
    await waitFor(() => expect(search).toHaveValue(''));
    fireEvent.keyDown(search, { key: 'Escape' });
    expect(search).toBeVisible();
    expect(await screen.findByRole('button', { name: 'Устав.pdf' })).toBeVisible();
    for (const { title } of folders)
      expect(screen.getByRole('button', { name: title })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.queryByRole('navigation', { name: 'Путь к документам' })).toBeNull();
  });

  it('переходит из поиска к доп. соглашению на второй странице договоров с полным путём для скачивания', async () => {
    const company = { id: '10', title: 'Восток' };
    const contract = { id: '26', title: 'Договор №26' };
    const nodes = [
      { type: 'company', company },
      { type: 'contracts', company },
      { type: 'contractStatus', company, active: true },
      { type: 'contract', company, contract },
      { type: 'agreements', company, contract },
    ];
    vi.mocked(ProcessDocumentsApi.prototype.list).mockResolvedValue({
      ...empty,
      files: [{ id: '12', title: 'Приложение.pdf' }],
    });
    client.request.mockImplementation(async ({ url, data }) => {
      if (url === 'processDocuments:sectionPermissions') return { data: { sections: { contracts: true } } };
      if (url === 'processDocuments:search')
        return {
          data: { data: [{ id: '12', title: 'Приложение.pdf', nodes, folders: [], target: { kind: 'scoped' } }] },
        };
      if (url === 'processDocuments:archiveContents') return archiveResponse;
      if (url === 'processDocuments:catalogList' && data.kind === 'contracts') {
        const rows =
          data.page === 1
            ? Array.from({ length: 25 }, (_, i) => ({ id: String(i + 1), title: 'Договор №' + (i + 1) }))
            : [contract];
        return { data: { data: rows, meta: { total: 26 } } };
      }
      if (url === 'processDocuments:catalogList' && data.kind === 'contractAttachments')
        return { data: { data: [{ id: '33', title: 'Контракт.pdf' }], meta: { total: 1 } } };
      throw new Error(url);
    });
    render(<CompanyFilesBlock root={{ type: 'company', company }} readOnly />);
    fireEvent.change(screen.getByRole('textbox', { name: 'Поиск по файлам' }), { target: { value: 'прилож' } });
    fireEvent.click(
      await screen.findByRole('button', { name: 'Восток / Контракты / Действующий / Договор №26 / Доп. соглашение' }),
    );
    const row = await screen.findByRole('button', { name: 'Доп. соглашение' });
    expect(row).toHaveAttribute('aria-expanded', 'true');
    expect(await screen.findByRole('button', { name: 'Приложение.pdf' })).toBeVisible();
    expect(
      screen.getByRole('button', { name: 'Контракт.pdf' }).compareDocumentPosition(row) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(ProcessDocumentsApi.prototype.list).toHaveBeenCalledWith(
      { companyId: '10', companyArea: 'contract:26' },
      null,
    );
    fireEvent.contextMenu(row);
    await checkArchive(['company:10', 'contracts:10', 'contractStatus:true', 'contract:26', 'agreements:26']);
  });

  it('показывает разрешительные из поиска и обновляет файлы внутри открытой ветки после сохранения карточки', async () => {
    const company = { id: '10', title: 'Восток' };
    const trail = [
      { id: 'working', title: 'В работе' },
      { id: 'valid', title: 'Действителен' },
      { id: 'permit-5', title: '5' },
    ];
    const nodes = [
      { type: 'company', company },
      { type: 'permits', company },
      ...trail.map((folder) => ({ type: 'permitGroup', company, folder })),
    ];
    const folders = vi
      .spyOn(DocumentsCatalogApi.prototype, 'folders')
      .mockResolvedValue([
        { ...trail[0], children: [{ ...trail[1], children: [{ ...trail[2], attachments: ['51'] }] }] },
      ]);
    let filename = 'Справка.pdf';
    client.request.mockImplementation(async ({ url }) => {
      if (url === 'processDocuments:sectionPermissions') return { data: { sections: { permits: true } } };
      if (url === 'processDocuments:search')
        return {
          data: {
            data: [
              {
                id: '3',
                title: filename,
                nodes,
                folders: [],
                target: { kind: 'attachment', collection: 'permit_documents', ownerId: '51' },
              },
            ],
          },
        };
      if (url === 'processDocuments:permitCatalogFiles') return { data: { files: [{ id: '3', title: filename }] } };
      throw new Error(url);
    });
    render(<CompanyFilesBlock root={{ type: 'company', company }} />);
    fireEvent.change(screen.getByRole('textbox', { name: 'Поиск по файлам' }), { target: { value: 'справка' } });
    fireEvent.click(
      await screen.findByRole('button', { name: 'Восток / Разрешительные документы / В работе / Действителен / 5' }),
    );
    await screen.findByRole('button', { name: '5', expanded: true });
    expect(await screen.findByRole('button', { name: 'Справка.pdf' })).toBeVisible();
    expect(folders).toHaveBeenCalledTimes(1);
    filename = 'Замена.pdf';
    act(() => {
      client.app.eventBus.dispatchEvent(
        new CustomEvent(catalogAttachmentsChanged, { detail: { resource: 'permit_documents', id: '51' } }),
      );
    });
    expect(await screen.findByRole('button', { name: 'Замена.pdf' })).toBeVisible();
    expect(screen.queryByText('Справка.pdf')).toBeNull();
    expect(screen.getByRole('button', { name: '5', expanded: true })).toBeVisible();
  });

  it('оставляет вход в права для администратора при закрытых разделах компании', async () => {
    client.request.mockResolvedValue({ data: { sections: {}, canManageAccess: true } });
    render(<CompanyFilesBlock root={{ type: 'company', company: { id: '10', title: 'Компания' } }} />);
    expect(await screen.findByRole('button', { name: /Права на документы/ })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Контракты' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Загрузить' })).toBeNull();
  });

  it('показывает загрузку сразу в компании и скрывает разделы без права просмотра', async () => {
    vi.mocked(ProcessDocumentsApi.prototype.list).mockResolvedValue({
      ...empty,
      permissions: { canWrite: true, canDelete: false },
    });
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
        if (url === 'processDocuments:permitCatalogFiles') return { data: { files: [{ id: '90', title: 'ДС.pdf' }] } };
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
      const dialog = vi.fn().mockReturnValue(null);
      client.app.getComponent.mockImplementation((name: string) =>
        name === 'SendFileLinksDialog' ? dialog : undefined,
      );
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
        if (url === 'processDocuments:catalogList')
          return { data: { data: [{ id: '92', title: 'Контракт.pdf' }], meta: { total: 1 } } };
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
      fireEvent.contextMenu(await screen.findByRole('button', { name: 'Контракт.pdf' }));
      fireEvent.click(await screen.findByRole('menuitem', { name: 'Переслать' }));
      await waitFor(() =>
        expect(dialog.mock.calls[0]?.[0].source).toEqual({
          kind: 'contracts',
          id: '92',
          ownerId: '17',
          companyId: '20',
        }),
      );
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
    expect(ProcessDocumentsApi.prototype.list).toHaveBeenCalledWith({ companyId: '10', companyArea: 'permits' }, null);
    expect(await screen.findByRole('button', { name: 'Действителен' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Загрузить' })).toBeNull();
  });
});
