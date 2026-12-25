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
import { ConfigProvider, theme } from 'antd';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { openDocumentTab } from '../DocumentPreviewDialog';
import { DocumentIntegrityDialog } from '../DocumentIntegrityDialog';
import { ScopedDocuments } from '../ScopedDocuments';
import { ShipmentWithOrders } from '../ShipmentWithOrders';
import { FormDocumentListContext } from '../DocumentsList';
import { formDraftTree } from '../formDraftTree';
import { CompanyFilesBlock } from '../CompanyFilesBlock';
import { CargoOrderDocuments } from '../CargoOrderDocuments';
import { DocumentCatalogContext } from '../DocumentCatalogContext';
import { DocumentSectionAccessDialog } from '../DocumentSectionAccessDialog';
import { ProcessDocumentsApi } from '../../../../entities/process-document';
import type { DocumentAccessRule } from '../../../../../contracts/processDocuments';

const { request, list } = vi.hoisted(() => ({ request: vi.fn(), list: vi.fn() }));
const listClients = vi.fn();
const client = {
  app: { getComponent: vi.fn() },
  auth: { role: 'operator' },
  request,
  resource: (name: string) => ({ list: name === 'russian_clients' ? listClients : list }),
};

vi.mock('@nocobase/client', () => ({
  Plugin: class {},
  useAPIClient: () => client,
  useApp: () => ({
    getComponent: (name: string) =>
      name === 'CargoShipmentOrders'
        ? ({ onOrderSaved }: { onOrderSaved(): void }) => <button onClick={onOrderSaved}>Сохранить заказ</button>
        : undefined,
  }),
  css: () => '',
}));

const scope = { companyId: '10', runId: '87' };
const folder = { id: '55', title: 'Декларантам', grants: null };

async function expectEmptyBranch(title: string) {
  const row = await screen.findByRole('button', { name: title, expanded: true });
  const folder = row.closest<HTMLElement>('.process-documents-folder');
  if (!folder) throw new Error('Нет строки папки ' + title);
  await waitFor(() => expect(within(folder).queryByRole('region', { name: 'Список документов' })).toBeNull());
  expect(folder).not.toHaveTextContent('Папка пуста');
}

describe('Доступ к открытой папке', () => {
  beforeEach(() => {
    request.mockReset();
    client.app.getComponent.mockReset();
    client.auth.role = 'operator';
    listClients.mockReset();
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

  function loadShipmentWithOrder(orderFolders: Array<{ id: string; title: string }> = []) {
    list.mockResolvedValue({
      data: {
        data: [
          { id: '25', shipment_id: '10', client_id: 7 },
          { id: '4', shipment_id: '999', client_id: 22 },
          { id: '5', shipment_id: null, client_id: 23 },
          { id: '6', client_id: 24 },
        ],
      },
    });
    listClients.mockResolvedValue({ data: { data: [{ id: '7', name: ' Иванов ' }] } });
    const cargo = { id: '8', title: 'Карго' };
    request.mockImplementation(async ({ url, data }) => {
      if (url === 'processDocuments:sectionPermissions') return { data: { sections: { shipments: true } } };
      const order = data.cargoOrderId === '25';
      const inside = data.folderId === '8';
      return {
        data: {
          currentFolder: inside ? cargo : null,
          breadcrumbs: inside ? [cargo] : [],
          folders: order ? orderFolders : inside ? [] : [cargo],
          files: order ? [{ id: '36', title: 'Счёт.pdf' }] : [],
          permissions: { canWrite: false, canDelete: false },
        },
      };
    });
  }

  it('открывает скачивание заказа карго и его вложенной папки с полным путём', async () => {
    loadShipmentWithOrder([{ id: '43', title: 'Счета' }]);
    const downloadFolder = vi.fn();
    render(
      <DocumentCatalogContext.Provider value={{ path: ['Поставка'], manageAccess: false, downloadFolder }}>
        <ScopedDocuments requestScope={{ shipmentId: '10' }} readOnly />
      </DocumentCatalogContext.Provider>,
    );
    fireEvent.click(await screen.findByText('Карго'));
    fireEvent.contextMenu(await screen.findByText('КГ-25 — Иванов'));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Скачать' }));
    expect(downloadFolder).toHaveBeenLastCalledWith('folder:8', 'order:25');
    fireEvent.click(screen.getByText('КГ-25 — Иванов'));
    fireEvent.click(await screen.findByRole('button', { name: 'Действия: Счета' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Скачать' }));
    expect(downloadFolder).toHaveBeenLastCalledWith('folder:8', 'order:25', 'folder:43');
  });

  it('возвращается из ДТ до корня ВЭД отдельными свайпами, даже если инерция ещё не закончилась', async () => {
    const processFolder = {
      id: 'process-1',
      title: 'Процесс №1',
      items: [{ id: '3', title: 'ТС №7', cards: [{ id: '42', title: 'ДТ №1' }] }],
    };
    const month = { id: '2026-11', title: 'Ноябрь', children: [processFolder] };
    const year = { id: '2026', title: '2026', children: [month] };
    request.mockImplementation(async ({ url }) => {
      if (url === 'processDocuments:sectionPermissions') return { data: { sections: { ved: true } } };
      if (url === 'processDocuments:catalogRunFolders') return { data: { folders: [year] } };
      return {
        data: { folders: [folder], files: [], breadcrumbs: [], permissions: { canWrite: false, canDelete: false } },
      };
    });
    render(<CompanyFilesBlock root={{ type: 'ved' }} readOnly />);
    for (const name of ['2026', 'Ноябрь', 'Процесс №1', 'ТС №7', 'ДТ №1']) {
      fireEvent.click(await screen.findByRole('button', { name }));
    }
    const folders = ['ДТ №1', 'ТС №7', 'Процесс №1', 'Ноябрь', '2026'];
    await screen.findAllByText(folder.title);
    function wheel(target: HTMLElement, timeStamp: number, deltaX: number) {
      const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaX });
      Object.defineProperty(event, 'timeStamp', { value: timeStamp });
      fireEvent(target, event);
    }
    for (const [index, title] of folders.entries()) {
      const row = screen.getByRole('button', { name: title });
      expect(row).toHaveAttribute('aria-expanded', 'true');
      const start = index * 240;
      wheel(row, start, -28);
      wheel(row, start + 16, -55);
      expect(row).toHaveAttribute('aria-expanded', 'false');
      if (index + 1 < folders.length) {
        const parent = screen.getByRole('button', { name: folders[index + 1] });
        for (const [step, delta] of [-88, -67, -33, -18, -8, -3, -1].entries()) {
          wheel(parent, start + 32 + step * 24, delta);
        }
        expect(parent).toHaveAttribute('aria-expanded', 'true');
      }
    }
    expect(screen.queryByRole('button', { name: 'Ноябрь' })).toBeNull();
  });

  it('оставляет предков и соседние ветки на месте, отменяет показ опоздавшего ответа после двух свайпов', async () => {
    const nested = { id: '56', title: 'Инвойсы' };
    const sibling = { id: '57', title: 'Счета' };
    let resume!: () => void;
    const pending = new Promise<void>((resolve) => {
      resume = resolve;
    });
    request.mockImplementation(async ({ data }) => {
      const last = data.folderId === nested.id;
      if (last) await pending;
      const invoices = data.folderId === folder.id;
      return {
        data: {
          breadcrumbs: last ? [folder, nested] : invoices ? [folder] : data.folderId ? [sibling] : [],
          folders: invoices ? [nested] : data.folderId ? [] : [folder, sibling],
          files: last
            ? [{ id: '90', title: 'Инвойс.pdf' }]
            : data.folderId === sibling.id
              ? [{ id: '91', title: 'Счёт.pdf' }]
              : [],
          permissions: { canWrite: false, canDelete: false },
        },
      };
    });
    render(<ScopedDocuments requestScope={{ shipmentId: '42' }} readOnly />);
    const invoices = await screen.findByRole('button', { name: folder.title });
    expect(request).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByText(sibling.title));
    await screen.findByText('Счёт.pdf');
    fireEvent.click(invoices);
    const child = await screen.findByRole('button', { name: nested.title });
    fireEvent.click(child);
    expect(child).toHaveAttribute('aria-expanded', 'true');
    expect(request).toHaveBeenCalledTimes(4);
    for (const row of [child, invoices]) {
      fireEvent.touchStart(row, { touches: [{ clientX: 10, clientY: 30 }] });
      fireEvent.touchEnd(row, { changedTouches: [{ clientX: 120, clientY: 30 }] });
      expect(row).toHaveAttribute('aria-expanded', 'false');
    }
    await act(async () => resume());
    expect(screen.queryByText('Инвойс.pdf')).toBeNull();
    expect(screen.queryByText(nested.title)).toBeNull();
    expect(screen.getByText('Счёт.pdf')).toBeVisible();
    expect(request).toHaveBeenCalledTimes(4);
  });

  it('показывает в Карго только папки связанной поставки и возвращается на один уровень свайпом', async () => {
    loadShipmentWithOrder();
    render(<ScopedDocuments requestScope={{ shipmentId: '10' }} title="Документы поставки" titleAsHeading />);
    fireEvent.click(await screen.findByText('Карго'));
    const link = await screen.findByText('КГ-25 — Иванов');
    expect(list).toHaveBeenCalledWith(expect.objectContaining({ filter: { shipment_id: '10' } }), expect.anything());
    expect(screen.queryByText(/^КГ-[456]\b/)).toBeNull();
    expect(listClients).toHaveBeenCalledWith(
      expect.objectContaining({ filter: { id: { $in: ['7'] } }, fields: ['id', 'name'] }),
      expect.anything(),
    );
    fireEvent.click(link);
    const file = await screen.findByText('Счёт.pdf');
    fireEvent.wheel(file, { deltaX: -15, deltaY: 110 });
    expect(file).toBeInTheDocument();
    fireEvent.wheel(file, { deltaX: -90, deltaY: 3 });
    fireEvent.wheel(screen.getByText('КГ-25 — Иванов'), { deltaX: -85, deltaY: 2 });
    await waitFor(() => expect(screen.queryByText('Счёт.pdf')).toBeNull());
    expect(screen.getByText('КГ-25 — Иванов')).toBeInTheDocument();
  });

  it('запрашивает имена пакетом и не подставляет имя из закрытого справочника', async () => {
    loadShipmentWithOrder();
    list.mockResolvedValue({
      data: {
        data: [
          { id: 25, shipment_id: 10, client: { id: 7 } },
          { id: 26, shipment_id: 10, client_id: '7' },
          { id: 27, shipment_id: 10, client_id: 8, client: { id: 8, name: 'Скрытый клиент' } },
          { id: 28, shipment_id: 10, client_id: 9 },
        ],
      },
    });
    listClients.mockResolvedValue({
      data: {
        data: [
          { id: 7, name: 'Иванов' },
          { id: 9, name: '   ' },
        ],
      },
    });
    render(<ScopedDocuments requestScope={{ shipmentId: '10' }} />);
    fireEvent.click(await screen.findByText('Карго'));
    await screen.findByText('КГ-25 — Иванов');
    expect(screen.getByText('КГ-26 — Иванов')).toBeVisible();
    expect(screen.getByText('КГ-27')).toBeVisible();
    expect(screen.getByText('КГ-28')).toBeVisible();
    expect(listClients).toHaveBeenCalledTimes(1);
    expect(listClients.mock.calls[0][0].filter).toEqual({ id: { $in: ['7', '8', '9'] } });
  });

  it('не показывает непривязанные заказы и не запрашивает их клиентов', async () => {
    loadShipmentWithOrder();
    list.mockResolvedValue({ data: { data: [{ id: '25', shipment_id: null, client_id: 7 }] } });
    render(<CompanyFilesBlock root={{ type: 'shipment', shipment: { id: '10', title: 'Поставка №10' } }} />);
    fireEvent.click(await screen.findByText('Карго'));
    await expectEmptyBranch('Карго');
    expect(screen.queryByText(/^КГ-/)).toBeNull();
    expect(listClients).not.toHaveBeenCalled();
  });

  it('обновляет подпись открытой папки при поздней загрузке имени клиента', async () => {
    loadShipmentWithOrder();
    let finish!: () => void;
    listClients.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = () => resolve({ data: { data: [{ id: '7', name: 'Иванов' }] } });
        }),
    );
    render(<CompanyFilesBlock root={{ type: 'shipment', shipment: { id: '10', title: 'Поставка №10' } }} />);
    fireEvent.click(await screen.findByText('Карго'));
    fireEvent.click(await screen.findByText('КГ-25'));
    const file = await screen.findByText('Счёт.pdf');
    await act(async () => finish());
    expect(screen.getByRole('button', { name: 'КГ-25 — Иванов' })).toHaveAttribute('aria-expanded', 'true');
    expect(file).toBeVisible();
  });

  it('при запрете справочника открывает документы по номеру заказа', async () => {
    loadShipmentWithOrder();
    listClients.mockRejectedValue({ response: { status: 403 } });
    render(<ScopedDocuments requestScope={{ shipmentId: '10' }} readOnly />);
    fireEvent.click(await screen.findByText('Карго'));
    fireEvent.click(await screen.findByText('КГ-25'));
    expect(await screen.findByText('Счёт.pdf')).toBeVisible();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('показывает имя в документах самого заказа и убирает его при смене роли', async () => {
    loadShipmentWithOrder();
    const view = render(<CargoOrderDocuments orderId="25" clientId="7" />);
    expect(await screen.findByText('Карго / КГ-25 — Иванов')).toBeVisible();
    expect(await screen.findByText('Счёт.pdf')).toBeVisible();
    client.auth.role = 'reader';
    listClients.mockResolvedValue({ data: { data: [] } });
    await act(async () => view.rerender(<CargoOrderDocuments orderId="25" clientId="7" />));
    expect(screen.getByText('Карго / КГ-25')).toBeVisible();
    expect(screen.queryByText(/Иванов/)).toBeNull();
  });

  it('в процессе показывает документы заказа без повторного запроса имени и подписи заказа', async () => {
    loadShipmentWithOrder();
    render(<CargoOrderDocuments orderId="25" clientId="7" inline />);
    expect(await screen.findByText('Счёт.pdf')).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Документы заказа' })).toBeVisible();
    expect(screen.queryByText(/Карго \/|КГ-25|Иванов/)).toBeNull();
    expect(listClients).not.toHaveBeenCalled();
  });

  it('при запрете доступа к документам заказа в процессе не оставляет пустую панель', async () => {
    request.mockRejectedValue({ response: { status: 403 } });
    const { container } = render(<CargoOrderDocuments orderId="25" clientId="7" inline />);
    await waitFor(() => expect(container).toBeEmptyDOMElement());
    expect(listClients).not.toHaveBeenCalled();
  });

  it('при раскрытии и отвязке заказа не дублирует и не скрывает черновики поставки', async () => {
    loadShipmentWithOrder();
    render(
      <ShipmentWithOrders shipmentId="10">
        <FormDocumentListContext.Provider
          value={formDraftTree(
            { controls: () => <button>Очистить черновик</button> },
            {
              batches: [
                { token: 'draft', ancestors: [], files: [{ id: 'draft', name: 'Документ поставки.pdf', size: 5 }] },
              ],
              pendingRemovals: [],
              shipmentDraft: false,
              supportsFolders: true,
            },
          )}
        >
          <ScopedDocuments requestScope={{ shipmentId: '10' }} title="Документы поставки" titleAsHeading />
        </FormDocumentListContext.Provider>
      </ShipmentWithOrders>,
    );
    fireEvent.click(await screen.findByText('Карго'));
    fireEvent.click(await screen.findByText('КГ-25 — Иванов'));
    await screen.findByText('Счёт.pdf');
    expect(screen.getByText('Документ поставки.pdf')).toBeVisible();
    expect(screen.getByText('Очистить черновик')).toBeVisible();
    list.mockResolvedValue({ data: { data: [{ id: '26', shipment_id: '10' }] } });
    fireEvent.click(screen.getByText('Сохранить заказ'));
    await screen.findByText('КГ-26');
    expect(screen.queryByText(/^КГ-25\b/)).toBeNull();
    expect(screen.queryByText('Счёт.pdf')).toBeNull();
    expect(screen.getByText('Документ поставки.pdf')).toBeVisible();
    expect(screen.getByText('Очистить черновик')).toBeVisible();
  });

  it('сохраняет поиск по всей поставке при раскрытии вложенного заказа', async () => {
    loadShipmentWithOrder();
    render(<CompanyFilesBlock root={{ type: 'shipment', shipment: { id: '10', title: 'Поставка №10' } }} />);
    fireEvent.click(await screen.findByText('Карго'));
    fireEvent.click(await screen.findByText('КГ-25 — Иванов'));
    await screen.findByText('Счёт.pdf');
    expect(screen.getByRole('button', { name: 'КГ-25 — Иванов' })).toHaveAttribute('aria-expanded', 'true');
    const search = screen.getByRole('textbox', { name: 'Поиск по файлам' });
    expect(search).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Карго' }));
    await waitFor(() => expect(search).toBeEnabled());
  });

  it('открывает безопасный предпросмотр в отдельной вкладке и освобождает его при закрытии', async () => {
    const page = document.implementation.createHTMLDocument();
    const tab = Object.assign(new EventTarget(), { opener: window as Window | null, document: page, close: vi.fn() });
    const open = vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window);
    try {
      const file = { name: '<img src=x>.exe', load: vi.fn() };
      await act(async () => {
        expect(openDocumentTab(file)).toBe(true);
      });
      expect(open).toHaveBeenCalledWith('about:blank', '_blank');
      expect(tab.opener).toBeNull();
      expect(page.title).toBe(file.name);
      expect(page.querySelector('img')).toBeNull();
      expect(page.body.textContent).toContain('Скачать');
      expect(file.load).not.toHaveBeenCalled();
      act(() => {
        tab.dispatchEvent(new Event('pagehide'));
      });
      expect(page.body.textContent).toBe('');
    } finally {
      open.mockRestore();
    }
  });

  function renderCatalog(readOnly = false) {
    return render(
      <DocumentCatalogContext.Provider
        value={{
          path: ['Компании', 'Агробизнес', 'ВЭД', 'ТС №87'],
          manageAccess: true,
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
      fireEvent.click(within(contents).getByRole('button', { name: 'Архив' }));
      await expectEmptyBranch('Архив');
      fireEvent.click(within(contents).getByRole('button', { name: 'Архив' }));
      expect(within(contents).getByRole('button', { name: 'Архив', expanded: false })).toBeVisible();
      if (files.length) expect(within(contents).getByRole('button', { name: files[0].title })).toBeVisible();
      else expect(screen.queryByText('Папка пуста')).toBeNull();
    },
  );

  it('показывает размеры обычных и системных папок компании, включая пустые', async () => {
    request.mockImplementation(async ({ url }) => {
      if (url === 'processDocuments:sectionPermissions')
        return { data: { sections: { company: true, permits: true, contracts: true } } };
      if (url === 'processDocuments:companyFolderSizes')
        return { data: { sizes: { 'permits:10': 3145728, 'contracts:10': 1024 } } };
      return {
        data: {
          folders: [
            { ...folder, file_size: 2048 },
            { id: '56', title: 'Пустая', file_size: 0 },
          ],
          files: [],
          breadcrumbs: [],
          permissions: { canWrite: false, canDelete: false },
        },
      };
    });
    render(<CompanyFilesBlock root={{ type: 'company', company: { id: '10', title: 'Компания' } }} />);
    for (const [title, bytes] of [
      ['Разрешительные документы', '3.0 МБ'],
      ['Контракты', '1.0 КБ'],
      [folder.title, '2.0 КБ'],
      ['Пустая', '0 Б'],
    ]) {
      const row = (await screen.findByText(title)).closest('.process-documents-row');
      await waitFor(() => expect(row).toHaveTextContent(bytes));
    }
  });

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
    expect(actions.parentElement).toContainElement(screen.getByText('Агробизнес'));
    fireEvent.click(screen.getByRole('button', { name: folder.title }));
    await expectEmptyBranch(folder.title);
    expect(within(actions).getByRole('button', { name: /Права на документы/ })).toBeVisible();
    expect(within(actions).getAllByRole('button')).toHaveLength(3);
  });

  it.each([false, true])(
    'раскрывает «По запросу» и «Учредительные документы» прямо в окне компании (пустая ветка %s)',
    async (virtual) => {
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
      expect(await screen.findByRole('button', { name: 'Агробизнес' })).toHaveAttribute('aria-expanded', 'true');
      fireEvent.click(await screen.findByRole('button', { name: requestFolder.title }));
      fireEvent.click(await screen.findByRole('button', { name: companyDocuments.title }));

      await expectEmptyBranch(companyDocuments.title);
      expect(screen.getByRole('button', { name: requestFolder.title })).toHaveAttribute('aria-expanded', 'true');
      expect(screen.getByRole('button', { name: companyDocuments.title })).toHaveAttribute('aria-expanded', 'true');
      expect(screen.getAllByText('Агробизнес')).toHaveLength(1);
      fireEvent.click(screen.getByRole('button', { name: companyDocuments.title }));
      expect(screen.queryByText('Папка пуста')).toBeNull();
      expect(screen.getByRole('button', { name: requestFolder.title })).toHaveAttribute('aria-expanded', 'true');
      fireEvent.click(screen.getByRole('button', { name: requestFolder.title }));
      expect(screen.queryByRole('button', { name: companyDocuments.title })).toBeNull();
    },
  );

  it.each(['ПКМ', 'общую кнопку'])('открывает нужную область прав через %s без замков у компаний', async (trigger) => {
    request.mockImplementation(async ({ url }) => {
      if (url === 'processDocuments:accessJournal')
        return { data: { companies: [{ id: '10', title: 'Нептун' }], sections: [], patterns: [], folders: [] } };
      if (url === 'processDocuments:catalogList')
        return { data: { data: [{ id: '10', title: 'Нептун' }], meta: { total: 1 } } };
      if (url === 'processDocuments:sectionPermissions')
        return { data: { sections: { company: true }, canManageAccess: true } };
      if (url === 'processDocuments:list')
        return {
          data: { folders: [], files: [], breadcrumbs: [], permissions: { canWrite: false, canDelete: false } },
        };
      return { data: { rules: [], inherited: [] } };
    });
    render(<CompanyFilesBlock root={{ type: 'catalog' }} />);
    const row = await screen.findByRole('button', { name: 'Нептун' });
    const access = screen.getByRole('button', { name: 'Права на документы' });
    expect(access).toBeVisible();
    expect(screen.getAllByRole('button', { name: /Права на документы/ })).toHaveLength(1);
    if (trigger === 'ПКМ') {
      fireEvent.contextMenu(row);
      fireEvent.click(await screen.findByRole('menuitem', { name: 'Права папки' }));
    } else fireEvent.click(access);
    await screen.findByRole('dialog', { name: 'Права на документы' });
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Компания' })).toBeVisible());
    const selected = trigger === 'ПКМ' ? 'Нептун' : 'Все компании';
    expect(screen.getByText(selected, { selector: '.ant-select-selection-item' })).toBeVisible();
    expect(request).toHaveBeenCalledWith(expect.objectContaining({ url: 'processDocuments:accessJournal', data: {} }));
  });

  it('открывает права конкретной папки через меню строки', async () => {
    loadDocuments(true);
    renderCatalog(true);
    const row = await screen.findByRole('button', { name: folder.title });
    expect(screen.queryByRole('button', { name: 'Настроить доступ' })).toBeNull();
    fireEvent.contextMenu(row, { clientX: 20, clientY: 40 });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Права папки' }));
    await waitFor(() => expect(screen.getByText('Компании / Агробизнес / ВЭД / ТС №87 / Декларантам')).toBeVisible());
    expect(screen.queryByRole('button', { name: 'Доступ к папке' })).toBeNull();
  });

  it('показывает пользовательские папки первого уровня в общих и локальных правах', async () => {
    list.mockResolvedValue({
      data: { data: [{ name: 'clerk', title: 'Делопроизводители', id: '42', nickname: 'Сотрудник' }] },
    });
    const key = '["company","внутренний архив"]';
    const company = { id: '10', title: 'Агробизнес' };
    const title = 'Внутренний архив';
    request.mockResolvedValue({
      data: {
        companies: [company, { id: '11', title: 'Нептун' }],
        sections: [],
        patterns: [{ key, owner: 'company', folderId: '60', path: [title], matchCount: 2, rules: [] }],
        folders: [
          { id: '60', parentId: null, title, key, companyIds: ['10'], ownerId: '10', ownerTitle: '', grants: null },
          { id: '61', parentId: null, title, key, companyIds: ['11'], ownerId: '11', ownerTitle: '', grants: null },
        ],
      },
    });
    const api = new ProcessDocumentsApi(client);
    const handlers = { onClose: vi.fn(), onSaved: vi.fn() };
    async function chooseArchive() {
      fireEvent.click(await screen.findByRole('button', { name: /Добавить правило/ }));
      fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Кому' }));
      fireEvent.click(await screen.findByText('Делопроизводители', { selector: '.ant-select-item-option-content' }));
      fireEvent.click(screen.getByRole('button', { name: title }));
    }
    const { unmount } = render(<DocumentSectionAccessDialog api={api} {...handlers} />);
    await chooseArchive();
    expect(screen.getByText(/Для существующих и новых папок по этому пути/)).toBeVisible();
    expect(screen.getByText('Все компании', { selector: '.ant-select-selection-item' })).toBeVisible();
    for (const right of ['Просмотр', 'Загрузка', 'Скачивание', 'Переименование', 'Удаление']) {
      const field = screen.getByRole('checkbox', { name: 'Внутренний архив · ' + right });
      expect(field).not.toBeChecked();
      expect(field).toBeDisabled();
    }
    fireEvent.click(screen.getByRole('button', { name: 'Все папки' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Все папки · Просмотр' }));
    fireEvent.click(screen.getByRole('button', { name: title }));
    expect(screen.getByRole('checkbox', { name: 'Внутренний архив · Просмотр' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Внутренний архив · Просмотр' })).toBeEnabled();
    expect(screen.getByRole('checkbox', { name: 'Внутренний архив · Удаление' })).toBeDisabled();
    expect(screen.queryByText('Учредительные документы')).toBeNull();
    expect(screen.queryByText('По запросу / Учредительные документы')).toBeNull();
    expect(request.mock.calls.some(([config]) => config.url === 'processDocuments:list')).toBe(false);
    unmount();
    render(<DocumentSectionAccessDialog api={api} company={company} {...handlers} />);
    await chooseArchive();
    expect(screen.getAllByRole('button', { name: 'По запросу' })).toHaveLength(1);
    await waitFor(() =>
      expect(screen.getByText(company.title, { selector: '.ant-select-selection-item' })).toBeVisible(),
    );
    expect(screen.queryByText(/Для существующих и новых папок/)).toBeNull();
    const read = await screen.findByRole('checkbox', { name: 'Внутренний архив · Просмотр' });
    expect(read).not.toBeChecked();
    expect(read).toBeDisabled();
  });

  it('сохраняет явное разрешение удаления ВЭД для менеджера и показывает его после открытия окна', async () => {
    let rules: DocumentAccessRule[] = [
      { kind: 'role', subject: 'manager', rights: { read: true, write: true, rename: false } },
    ];
    list.mockResolvedValue({ data: { data: [{ name: 'manager', title: 'Менеджер', id: '18', nickname: 'Анна' }] } });
    request.mockImplementation(async ({ url, data }) => {
      if (url === 'processDocuments:saveAccessChanges') {
        rules = data.changes[0].rules;
        return { data: true };
      }
      return {
        data: { companies: [], sections: [{ section: 'ved', companyId: null, rules }], patterns: [], folders: [] },
      };
    });

    const api = new ProcessDocumentsApi(client);
    const handlers = { onClose: vi.fn(), onSaved: vi.fn() };
    const { unmount } = render(<DocumentSectionAccessDialog api={api} {...handlers} />);
    fireEvent.click(await screen.findByRole('button', { name: 'ВЭД' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Изменить правило для Все папки · Менеджер' }));
    const checkbox = await screen.findByRole('checkbox', { name: 'Все папки · Удаление' });
    expect(checkbox).not.toBeChecked();
    fireEvent.click(checkbox);
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить правило' }));
    await waitFor(() => expect(handlers.onSaved).toHaveBeenCalledOnce());
    expect(rules).toEqual([
      { kind: 'role', subject: 'manager', rights: { read: true, write: true, rename: false, delete: true } },
    ]);
    unmount();
    render(<DocumentSectionAccessDialog api={api} {...handlers} />);
    fireEvent.click(await screen.findByRole('button', { name: 'ВЭД' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Изменить правило для Все папки · Менеджер' }));
    expect(await screen.findByRole('checkbox', { name: 'Все папки · Удаление' })).toBeChecked();
  });

  it('отправляет вложенный файл и пустую папку перетаскиванием в одном запросе', async () => {
    loadDocuments(false);
    renderCatalog();
    const list = await screen.findByRole('region', { name: 'Список документов' });
    await screen.findByRole('button', { name: folder.title });
    const file = new File(['копия'], 'Акт.txt');
    const fileEntry = { name: file.name, isFile: true, file: (load: (file: File) => void) => load(file) };
    const empty = {
      name: 'Архив',
      isDirectory: true,
      createReader: () => ({ readEntries: (load: (entries: []) => void) => load([]) }),
    };
    const pages = [[fileEntry, empty], []];
    const directory = {
      name: 'Сканы',
      isDirectory: true,
      createReader: () => ({
        readEntries: (load: (entries: (typeof pages)[number]) => void) => load(pages.shift() ?? []),
      }),
    };
    fireEvent.drop(list, {
      dataTransfer: { types: ['Files'], files: [], items: [{ webkitGetAsEntry: () => directory }] },
    });
    const dialog = within(await screen.findByRole('dialog', { name: 'Загрузка папки' }));
    expect(dialog.getByText('Сканы')).toBeInTheDocument();
    expect(dialog.getByText('Акт.txt')).toBeInTheDocument();
    expect(dialog.getByText('Архив')).toBeInTheDocument();
    expect(request).not.toHaveBeenCalledWith(expect.objectContaining({ url: 'processDocuments:uploadFiles' }));
    fireEvent.click(dialog.getByRole('button', { name: 'Загрузить папку' }));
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
      const file = { id: '18', title: 'Инвойс.pdf', deletionVersion: 'a'.repeat(64) };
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
          ? ({ type: 'run', run: { id: '87', title: 'ТС №87' } } as const)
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
          data: expect.objectContaining({ documentId: file.id, deletionVersion: file.deletionVersion }),
        }),
      );
    },
  );

  it.each([{ cargoOrderId: '74' }, { runId: '52' }, { draftToken: '0123456789abcdef' }])(
    'отправляет ссылку только на сохранённый документ %j',
    async (requestScope) => {
      client.app.getComponent.mockImplementation((name: string) =>
        name === 'SendFileLinksDialog'
          ? ({ source }: { source: object }) => <span>{JSON.stringify(source)}</span>
          : undefined,
      );
      request.mockResolvedValue({
        data: {
          breadcrumbs: [],
          folders: [],
          files: [{ id: '18', title: 'Справка.pdf', canDownload: false }],
          permissions: { canWrite: false, canDelete: false, canRename: true, canDownload: false },
        },
      });
      render(<ScopedDocuments requestScope={requestScope} />);
      fireEvent.click(await screen.findByRole('button', { name: 'Действия: Справка.pdf' }));
      const menu = within(await screen.findByRole('menu'));
      const share = menu.queryByRole('menuitem', { name: 'Переслать' });
      if ('draftToken' in requestScope) expect(share).toBeNull();
      else {
        fireEvent.click(menu.getByRole('menuitem', { name: 'Переслать' }));
        await screen.findByText(JSON.stringify({ kind: 'document', id: '18' }));
      }
    },
  );

  it('переименовывает документ без разрешения на скачивание, сохраняя расширение и область черновика', async () => {
    const draftToken = '0123456789abcdef';
    let title = 'Справка.pdf';
    request.mockImplementation(async ({ url, data }) => {
      if (url === 'processDocuments:renameEntry') {
        title = data.title + '.pdf';
        return { data: true };
      }
      return {
        data: {
          breadcrumbs: [],
          folders: [],
          files: [{ id: '18', title, original_filename: 'Справка.pdf', canDownload: false }],
          permissions: { canWrite: false, canDelete: false, canRename: true, canDownload: false },
        },
      };
    });
    render(<ScopedDocuments requestScope={{ draftToken }} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Действия: Справка.pdf' }));
    const menu = await screen.findByRole('menu');
    expect(within(menu).queryByRole('menuitem', { name: 'Скачать' })).toBeNull();
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Переименовать' }));
    const modal = within(await screen.findByRole('dialog'));
    expect(modal.getByLabelText('Новое имя')).toHaveValue('Справка');
    fireEvent.change(modal.getByLabelText('Новое имя'), { target: { value: 'Счёт' } });
    fireEvent.click(modal.getByRole('button', { name: 'Сохранить' }));
    await screen.findByRole('button', { name: 'Счёт.pdf' });
    expect(request).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'processDocuments:renameEntry',
        data: { kind: 'file', id: '18', title: 'Счёт', draftToken },
      }),
    );
  });

  it('запрашивает состав папки и удаляет её только после подтверждения', async () => {
    let folders = [{ id: '46', title: 'Отчёты' }];
    const deletionVersion = 'b'.repeat(64);
    request.mockImplementation(async ({ url }) => {
      if (url === 'processDocuments:folderDeleteSummary')
        return { data: { title: 'Отчёты за год', folders: 2, files: 3, deletionVersion } };
      if (url === 'processDocuments:deleteFolder') {
        folders = [];
        return { data: true };
      }
      return { data: { breadcrumbs: [], folders, files: [], permissions: { canWrite: true, canDelete: true } } };
    });
    render(<ScopedDocuments requestScope={scope} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Действия: Отчёты' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Удалить' }));
    const modal = within(await screen.findByRole('dialog'));
    expect(modal.getByText('Удалить папку «Отчёты за год»?')).toBeInTheDocument();
    expect(modal.getByText(/2 вложенных папок и 3 файлов/)).toBeInTheDocument();
    expect(request).not.toHaveBeenCalledWith(expect.objectContaining({ url: 'processDocuments:deleteFolder' }));
    fireEvent.click(modal.getByRole('button', { name: 'Удалить папку' }));
    await screen.findByText('Папка пуста');
    expect(request).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'processDocuments:deleteFolder',
        data: expect.objectContaining({ folderId: '46', deletionVersion }),
      }),
    );
  });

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
    await expectEmptyBranch('Учредительные документы');
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('при первой загрузке в «Учредительные документы» сохраняет раскрытую ветку и загружает файл один раз', async () => {
    const path = [
      { id: '60', title: 'По запросу' },
      { id: '61', title: 'Учредительные документы' },
    ];
    const uploads: string[] = [];
    let created = 0;
    request.mockImplementation(async ({ url, data }) => {
      if (url === 'processDocuments:createFolder') {
        expect(data.parentFolderId).toBe(created ? path[0].id : null);
        expect(data.title).toBe(path[created].title);
        return { data: path[created++] };
      }
      if (url === 'processDocuments:uploadFiles') {
        uploads.push(data.get('folderId'));
        return { data: true };
      }
      const depth = path.findIndex(({ id }) => id === data.folderId) + 1;
      return {
        data: {
          breadcrumbs: path.slice(0, depth),
          folders: created > depth ? [path[depth]] : [],
          emptyRequestFolders: created === depth && path[depth] ? [path[depth].title] : [],
          files: depth === 2 && uploads.length ? [{ id: '42', title: 'Устав.pdf' }] : [],
          permissions: { canWrite: true, canDelete: false },
        },
      };
    });
    render(<ScopedDocuments requestScope={{ companyId: '10', companyArea: 'company' }} showRequestFolders />);
    for (const { title } of path) fireEvent.click(await screen.findByRole('button', { name: title }));
    expect(request).toHaveBeenCalledTimes(1);
    await expectEmptyBranch('Учредительные документы');
    fireEvent.drop(screen.getByRole('button', { name: 'Учредительные документы' }), {
      dataTransfer: { types: ['Files'], files: [new File(['test'], 'Устав.pdf')], items: [] },
    });
    expect(await screen.findByText('Устав.pdf')).toBeVisible();
    for (const { title } of path) {
      expect(screen.getByRole('button', { name: title })).toHaveAttribute('aria-expanded', 'true');
    }
    expect(uploads).toEqual(['61']);
    expect(created).toBe(2);
  });

  it('обновляет содержимое раскрытой папки после загрузки на её строку и сохраняет общий список', async () => {
    let saved = false;
    request.mockImplementation(async ({ url, data }) => {
      if (url === 'processDocuments:uploadFiles') {
        saved = data.get('folderId') === folder.id;
        return { data: true };
      }
      const nested = data.folderId === folder.id;
      return {
        data: {
          breadcrumbs: nested ? [folder] : [],
          folders: nested ? [] : [{ ...folder, file_size: saved ? 4 : 0 }],
          files: nested ? (saved ? [{ id: '3', title: 'Новый.pdf' }] : []) : [{ id: '4', title: 'В корне.pdf' }],
          permissions: { canWrite: true, canDelete: false },
        },
      };
    });
    render(<ScopedDocuments requestScope={scope} />);
    const root = await screen.findByRole('button', { name: 'В корне.pdf' });
    const child = screen.getByRole('button', { name: folder.title });
    expect(root.compareDocumentPosition(child) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(child);
    await expectEmptyBranch(folder.title);
    fireEvent.drop(child, {
      dataTransfer: { types: ['Files'], files: [new File(['test'], 'Новый.pdf')], items: [] },
    });
    expect(await screen.findByText('Новый.pdf')).toBeVisible();
    expect(child).toHaveAttribute('aria-expanded', 'true');
    expect(child.closest('.process-documents-row')).toHaveTextContent('4 Б');
    expect(root).toBeVisible();
    expect(screen.getAllByRole('button', { name: 'Обновить' })).toHaveLength(1);
  });

  it('раскрывает путь из поиска относительно закреплённой папки и сохраняет полный путь скачивания', async () => {
    const trail = [
      { id: '60', title: 'По запросу' },
      { id: '61', title: 'Учредительные документы' },
      { id: '62', title: 'Сканы' },
      { id: '63', title: 'Уставы' },
      { id: '64', title: 'Редакции' },
    ];
    const downloadFolder = vi.fn();
    request.mockImplementation(async ({ data }) => {
      const depth = trail.findIndex(({ id }) => id === data.folderId) + 1;
      return {
        data: {
          breadcrumbs: trail.slice(0, depth),
          folders: trail.slice(depth, depth + 1),
          files: depth === 4 ? [{ id: '77', title: 'Устав.pdf' }] : [],
          permissions: { canWrite: false, canDelete: false },
        },
      };
    });
    render(
      <DocumentCatalogContext.Provider
        value={{
          path: ['Компания', 'Учредительные документы'],
          initialFolderIds: ['62', '63'],
          manageAccess: false,
          downloadFolder,
        }}
      >
        <ScopedDocuments requestScope={{ companyId: '10', companyArea: 'company' }} rootFolderId="61" readOnly />
      </DocumentCatalogContext.Provider>,
    );
    expect(await screen.findByText('Устав.pdf')).toBeVisible();
    expect(request.mock.calls.map(([config]) => config.data.folderId)).toEqual(['61', '62', '63']);
    fireEvent.contextMenu(screen.getByRole('button', { name: 'Редакции' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Скачать' }));
    expect(downloadFolder).toHaveBeenCalledWith(...trail.map(({ id }) => 'folder:' + id));
  });

  it('сбрасывает виртуальную папку при переходе к другой компании', async () => {
    request.mockImplementation(async ({ data }) => ({
      data: {
        breadcrumbs: [],
        folders: [],
        files: data.companyId === '20' ? [{ id: '98', title: 'Документ другой компании.pdf' }] : [],
        permissions: { canWrite: false, canDelete: false },
        emptyRequestFolders: ['По запросу'],
      },
    }));
    const { rerender } = render(
      <ScopedDocuments requestScope={{ companyId: '10', companyArea: 'company' }} showRequestFolders />,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'По запросу' }));
    fireEvent.click(screen.getByRole('button', { name: 'Учредительные документы' }));
    rerender(<ScopedDocuments requestScope={{ companyId: '20', companyArea: 'company' }} showRequestFolders />);
    expect(await screen.findByRole('button', { name: 'Документ другой компании.pdf' })).toBeVisible();
    expect(screen.queryByText('Учредительные документы')).toBeNull();
  });

  it('учитывает запрет записи виртуальной папки при перетаскивании и открытии', async () => {
    request.mockResolvedValue({
      data: {
        breadcrumbs: [],
        folders: [],
        files: [],
        permissions: { canWrite: true, canDelete: false },
        emptyRequestFolders: ['По запросу'],
        virtualFolderWrite: { 'По запросу': true, 'Учредительные документы': false },
      },
    });
    render(<ScopedDocuments requestScope={{ companyId: '10', companyArea: 'company' }} showRequestFolders />);
    fireEvent.click(await screen.findByRole('button', { name: 'По запросу' }));
    expect(screen.getByRole('button', { name: /Загрузить/ })).toBeEnabled();
    const dataTransfer = { types: ['Files'], files: [new File(['test'], 'Акт.txt')], items: [], dropEffect: '' };
    const list = screen.getByRole('button', { name: 'По запросу' });
    fireEvent.dragOver(list, { dataTransfer });
    expect(dataTransfer.dropEffect).toBe('copy');

    const folder = screen.getByRole('button', { name: 'Учредительные документы' });
    fireEvent.dragOver(folder, { dataTransfer });
    expect(dataTransfer.dropEffect).toBe('none');
    fireEvent.drop(folder, { dataTransfer });
    fireEvent.click(folder);
    fireEvent.contextMenu(folder);
    const menu = within(await screen.findByRole('menu'));
    await waitFor(() => expect(menu.getByRole('menuitem', { name: 'Свернуть' })).toBeVisible());
    expect(menu.queryByRole('menuitem', { name: /Загрузить|Создать папку/ })).toBeNull();
    await expectEmptyBranch('Учредительные документы');
    dataTransfer.dropEffect = 'copy';
    fireEvent.dragOver(folder, { dataTransfer });
    expect(dataTransfer.dropEffect).toBe('none');
    fireEvent.drop(folder, { dataTransfer });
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

  it('сохраняет настройки раскрытой папки через меню её строки', async () => {
    loadDocuments(true);
    render(<ScopedDocuments requestScope={scope} />);

    fireEvent.click(await screen.findByRole('button', { name: folder.title }));
    fireEvent.click(await screen.findByRole('button', { name: 'Действия: ' + folder.title }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Права папки' }));
    await screen.findByRole('dialog', { name: /Права папки «Декларантам»/ });
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Декларантам · Просмотр' }));
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить права' }));
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith(
        expect.objectContaining({
          url: 'processDocuments:setFolderAccess',
          data: {
            folderId: folder.id,
            grants: { rules: [{ kind: 'role', subject: 'declarant', rights: { read: false } }] },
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

describe('Проверка целостности документов', () => {
  beforeEach(() => {
    request.mockReset();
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

  it('не показывает управление пропажей обычному пользователю и открывает другую ветку', async () => {
    request.mockResolvedValue({
      data: {
        breadcrumbs: [],
        files: [],
        folders: [],
        permissions: { canWrite: false, canDelete: false },
        storageIssue: 'missingFolder',
        unavailableFiles: [{ id: '4', title: 'Пропал.txt', reason: 'missingFolder' }],
      },
    });
    const open = vi.fn();
    render(<ScopedDocuments requestScope={scope} extraFolders={[{ id: '7', title: 'Контракты', open }]} />);
    expect(await screen.findByText('Пропал.txt')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Проверить' })).toBeNull();
    fireEvent.click(screen.getByText('Контракты'));
    expect(open).toHaveBeenCalled();
  });

  it('проходит все страницы, отправляет выбранную копию и открывает журнал операций', async () => {
    const version = 'b'.repeat(64);
    const issue = {
      id: '19',
      owner: 'company:1',
      title: 'Копия.txt',
      size: 3,
      folders: ['Файлы'],
      reason: 'missingFolder',
      version,
    };
    const changed = vi.fn();
    const uploaded = vi.fn();
    request.mockImplementation(async ({ url, data }) => {
      if (url === 'processDocuments:checkIntegrity')
        return {
          data: data.after === '18' ? { checked: 1, issues: [issue] } : { checked: 18, issues: [], next: '18' },
        };
      if (url === 'processDocuments:restoreMissing') {
        uploaded(data.get('documentId'), data.get('version'), data.get('filePaths'), data.get('files').size);
        return { data: true };
      }
      if (url === 'processDocuments:documentEvents')
        return {
          data: {
            events: [
              {
                id: '7',
                kind: 'restored',
                title: 'Копия.txt',
                target: 'file',
                targetId: '19',
                actorId: '8',
                owner: 'company:1',
                occurredAt: '2026-01-01T00:00:00Z',
              },
            ],
          },
        };
      throw new Error('Неверный запрос');
    });
    render(<DocumentIntegrityDialog api={new ProcessDocumentsApi(client)} onClose={vi.fn()} onChanged={changed} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Проверить все документы' }));
    expect(await screen.findByText('Проверено документов — 19. Проблем — 1.')).toBeInTheDocument();
    const input = document.querySelector('input[type=file]');
    if (!input) throw new Error('Нет кнопки загрузки');
    fireEvent.change(input, { target: { files: [new File(['CRM'], 'Копия.txt', { type: 'text/plain' })] } });
    fireEvent.click(await screen.findByRole('button', { name: 'Восстановить' }));
    await waitFor(() => expect(changed).toHaveBeenCalledOnce());
    expect(uploaded).toHaveBeenCalledWith('19', version, JSON.stringify(['Копия.txt']), 3);
    fireEvent.click(screen.getByRole('tab', { name: 'Журнал операций' }));
    expect(await screen.findByText('Восстановление из копии')).toBeInTheDocument();
  });

  it('запрашивает подтверждение администратора и передаёт версию только после согласия', async () => {
    const file = { id: '9', title: 'Утерян.txt', reason: 'missingFile' };
    const version = 'a'.repeat(64);
    let forgotten = false;
    request.mockImplementation(async ({ url }) => {
      if (url === 'processDocuments:checkIntegrity')
        return { data: { checked: 1, issues: [{ ...file, version, size: 3, owner: 'company:1', folders: ['Акты'] }] } };
      if (url === 'processDocuments:forgetMissing') {
        forgotten = true;
        return { data: true };
      }
      return {
        data: {
          breadcrumbs: [],
          files: [],
          folders: [],
          permissions: { canManageAccess: true, canDelete: true, canWrite: true },
          unavailableFiles: forgotten ? [] : [file],
        },
      };
    });
    render(<ScopedDocuments requestScope={scope} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Проверить' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Удалить запись' }));
    expect(await screen.findByText('Удалить запись о пропавшем файле?')).toBeTruthy();
    expect(forgotten).toBe(false);
    const buttons = screen.getAllByRole('button', { name: 'Удалить запись' });
    fireEvent.click(buttons[buttons.length - 1]);
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith({
        url: 'processDocuments:forgetMissing',
        method: 'post',
        data: { documentId: '9', version, confirm: true },
      }),
    );
  });
});
