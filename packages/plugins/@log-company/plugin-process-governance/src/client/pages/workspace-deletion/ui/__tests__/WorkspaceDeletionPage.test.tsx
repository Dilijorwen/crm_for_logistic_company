/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App } from 'antd';
import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceDeletionPage } from '../WorkspaceDeletionPage';

const { runs, shipments, linkedShipments, preview, remove, notify, client } = vi.hoisted(() => ({
  runs: vi.fn(),
  shipments: vi.fn(),
  linkedShipments: vi.fn(),
  preview: vi.fn(),
  remove: vi.fn(),
  notify: vi.fn(),
  client: {},
}));

vi.mock('@nocobase/client', () => ({
  DataSourceProvider: ({ children }: { children: React.ReactNode }) => children,
  useAPIClient: () => client,
  useApp: () => ({ flowEngine: {} }),
}));
vi.mock('../../../../features/workspace-actions', () => ({
  useWorkspaceDeletionPermissions: () => ({
    canOpen: true,
    canReadRuns: true,
    canReadShipments: true,
  }),
}));
vi.mock('../../../../shared/lib', () => ({ notifyWorkspaceChanged: notify }));
vi.mock('../../api/WorkspaceDeletionApi', () => ({
  deletionPageSize: 9,
  WorkspaceDeletionApi: class {
    runs = runs;
    standaloneShipments = shipments;
    linkedShipments = linkedShipments;
    preview = preview;
    remove = remove;
  },
}));

const shared = {
  id: '501',
  number: '33',
  client: 'ДОХОНГ',
  invoice: 'INV-1',
  declaration: '42666',
  application: '—',
  blockReason: null,
};
const separate = { ...shared, id: '502', number: '44' };
const previewResult = {
  runs: [{ id: '1', number: '148' }],
  shipments: [
    { id: '501', number: '33' },
    { id: '502', number: '44' },
  ],
  standaloneShipments: [{ id: '503', number: '45' }],
  affectedRuns: [{ id: '2', number: '149' }],
  emptiedRuns: [{ id: '2', number: '149' }],
  revision: 'confirmed-preview',
};

function renderPage() {
  render(
    <MemoryRouter>
      <App>
        <WorkspaceDeletionPage />
      </App>
    </MemoryRouter>,
  );
}

describe('Страница удаления машин и карточек ДТ', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    runs.mockImplementation(async (page: number) => ({
      rows: [
        {
          id: String(page),
          number: String(147 + page),
          transport: 'Авто',
          registration: 'ТЕСТ',
          managers: 'Менеджер',
          declarants: 'Декларант',
          blockReason: null,
        },
      ],
      total: 10,
    }));
    linkedShipments.mockResolvedValue({ rows: [shared], total: 1 });
    shipments.mockResolvedValue({ rows: [separate], total: 1 });
    preview.mockResolvedValue(previewResult);
    remove.mockResolvedValue(undefined);
  });

  it('сохраняет выбор между страницами и удаляет только после просмотра серверных последствий', async () => {
    renderPage();
    const linked = screen.getByRole('region', { name: 'Транспортные средства' });
    const standalone = screen.getByRole('region', { name: 'Карточки ДТ без ТС' });
    fireEvent.click(await within(linked).findByRole('checkbox', { name: 'Отметить ТС №148' }));
    expect(linkedShipments).not.toHaveBeenCalled();
    fireEvent.click(within(linked).getByRole('button', { name: 'Карточки ДТ ТС №148' }));
    fireEvent.click(await within(linked).findByRole('checkbox', { name: 'Отметить карточку ДТ №33' }));
    fireEvent.click(await within(standalone).findByRole('checkbox', { name: 'Отметить карточку ДТ №44' }));
    fireEvent.click(within(linked).getByTitle('2'));
    expect(await within(linked).findByRole('checkbox', { name: 'Отметить ТС №149' })).not.toBeChecked();
    fireEvent.click(within(linked).getByRole('button', { name: 'Карточки ДТ ТС №149' }));
    expect(await within(linked).findByRole('checkbox', { name: 'Отметить карточку ДТ №33' })).toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: 'Проверить удаление' }));
    const confirmation = await screen.findByRole('dialog');
    const selection = { runIds: ['1'], shipmentIds: ['501', '502'] };
    expect(preview).toHaveBeenCalledWith(selection);
    expect(within(confirmation).getByText(/Карточки ДТ, которые останутся без ТС.*№45/)).toBeInTheDocument();
    expect(within(confirmation).getByText(/ТС, которые опустеют.*№149/)).toBeInTheDocument();
    expect(remove).not.toHaveBeenCalled();
    fireEvent.click(within(confirmation).getByRole('button', { name: 'Удалить выбранное' }));
    await waitFor(() => expect(remove).toHaveBeenCalledWith(selection, 'confirmed-preview'));
    await waitFor(() => expect(notify).toHaveBeenCalled());
  });

  it('объясняет запрет на конкретную карточку ДТ и сохраняет остальной список при ошибке вложенной загрузки', async () => {
    shipments.mockResolvedValue({ rows: [{ ...separate, blockReason: 'forbidden' }], total: 1 });
    linkedShipments.mockRejectedValue(new Error('offline'));
    renderPage();
    const blocked = await screen.findByRole('checkbox', { name: 'Отметить карточку ДТ №44' });
    expect(blocked).toBeDisabled();
    expect(blocked).toHaveAccessibleDescription('Нет права на удаление.');
    const run = await screen.findByRole('checkbox', { name: 'Отметить ТС №148' });
    fireEvent.click(screen.getByRole('button', { name: 'Карточки ДТ ТС №148' }));
    expect(await screen.findByText('Не удалось загрузить карточки ДТ ТС.')).toBeVisible();
    expect(run).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Проверить удаление' })).toBeDisabled();
  });

  it('при наличии сетевых документов объясняет отказ без внутренних деталей и сохраняет выбор', async () => {
    remove.mockRejectedValueOnce({
      response: { status: 409, data: { errors: [{ code: 'OWNER_HAS_SHARED_DOCUMENTS', message: 'Внутренний путь' }] } },
    });
    renderPage();
    const shipment = await screen.findByRole('checkbox', { name: 'Отметить карточку ДТ №44' });
    fireEvent.click(shipment);
    fireEvent.click(screen.getByRole('button', { name: 'Проверить удаление' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Удалить выбранное' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(shipment).toBeChecked();
    expect(screen.getByText(/файлы в сетевой папке/)).toBeVisible();
    expect(screen.queryByText('Внутренний путь')).not.toBeInTheDocument();
  });

  it('после конфликта сохраняет выбор и запрашивает свежее подтверждение', async () => {
    remove.mockRejectedValueOnce({ response: { status: 409 } });
    renderPage();
    const shipment = await screen.findByRole('checkbox', { name: 'Отметить карточку ДТ №44' });
    fireEvent.click(shipment);
    const review = screen.getByRole('button', { name: 'Проверить удаление' });
    fireEvent.click(review);
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Удалить выбранное' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(shipment).toBeChecked();
    expect(screen.getByText('Данные изменились. Проверьте удаление ещё раз.')).toBeVisible();
    fireEvent.click(review);
    await screen.findByRole('dialog');
    expect(preview).toHaveBeenCalledTimes(2);
  });
});
