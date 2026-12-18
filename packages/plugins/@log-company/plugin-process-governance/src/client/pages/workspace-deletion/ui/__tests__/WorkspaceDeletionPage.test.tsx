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
    canReadProcesses: true,
    canReadRuns: true,
    canReadShipments: true,
  }),
}));
vi.mock('../../../../shared/lib', () => ({ notifyWorkspaceChanged: notify }));
vi.mock('../../api/WorkspaceDeletionApi', () => ({
  deletionPageSize: 9,
  WorkspaceDeletionApi: class {
    groups = runs;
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
  runs: [{ id: '1', number: 'А 317 КМ 125' }],
  shipments: [
    { id: '501', number: '33' },
    { id: '502', number: '44' },
  ],
  standaloneShipments: [{ id: '503', number: '45' }],
  affectedRuns: [{ id: '2', number: 'М 582 РТ 25' }],
  emptiedRuns: [{ id: '2', number: 'М 582 РТ 25' }],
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
  const vehicle = (page: number) => ({
    id: String(page),
    number: page === 1 ? 'А 317 КМ 125' : 'М 582 РТ 25',
    transport: 'Авто',
    managers: 'Менеджер',
    declarants: 'Декларант',
    blockReason: null,
  });

  function processGroup() {
    const vehicles = [vehicle(1), vehicle(2)];
    return {
      process: { id: '7', number: '7', runs: vehicles, shipments: [shared], blockReason: null },
      runs: vehicles,
    };
  }

  beforeEach(() => {
    vi.clearAllMocks();
    runs.mockImplementation(async (page: number) => ({
      rows: [{ runs: [vehicle(page)] }],
      total: 10,
    }));
    linkedShipments.mockResolvedValue({ rows: [shared], total: 1 });
    shipments.mockResolvedValue({ rows: [separate], total: 1 });
    preview.mockResolvedValue(previewResult);
    remove.mockResolvedValue(undefined);
  });

  it('сохраняет выбор между страницами и удаляет только после просмотра серверных последствий', async () => {
    renderPage();
    const linked = screen.getByRole('region', { name: 'Процессы и транспортные средства' });
    const standalone = screen.getByRole('region', { name: 'Карточки ДТ без ТС' });
    fireEvent.click(await within(linked).findByRole('checkbox', { name: 'Отметить ТС А 317 КМ 125' }));
    expect(linkedShipments).not.toHaveBeenCalled();
    fireEvent.click(within(linked).getByRole('button', { name: 'Карточки ДТ ТС А 317 КМ 125' }));
    fireEvent.click(await within(linked).findByRole('checkbox', { name: 'Отметить карточку ДТ №33' }));
    fireEvent.click(await within(standalone).findByRole('checkbox', { name: 'Отметить карточку ДТ №44' }));
    fireEvent.click(within(linked).getByTitle('2'));
    expect(await within(linked).findByRole('checkbox', { name: 'Отметить ТС М 582 РТ 25' })).not.toBeChecked();
    fireEvent.click(within(linked).getByRole('button', { name: 'Карточки ДТ ТС М 582 РТ 25' }));
    expect(await within(linked).findByRole('checkbox', { name: 'Отметить карточку ДТ №33' })).toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: 'Удалить' }));
    const confirmation = await screen.findByRole('dialog');
    const selection = { runIds: ['1'], shipmentIds: ['501', '502'] };
    expect(preview).toHaveBeenCalledWith(selection);
    expect(within(confirmation).getByText(/Карточки ДТ, которые останутся без ТС.*№45/)).toBeInTheDocument();
    expect(within(confirmation).getByText(/ТС, которые опустеют.*М 582 РТ 25/)).toBeInTheDocument();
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
    const run = await screen.findByRole('checkbox', { name: 'Отметить ТС А 317 КМ 125' });
    fireEvent.click(screen.getByRole('button', { name: 'Карточки ДТ ТС А 317 КМ 125' }));
    expect(await screen.findByText('Не удалось загрузить карточки ДТ ТС.')).toBeVisible();
    expect(run).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Удалить' })).toBeDisabled();
  });

  it('при наличии сетевых документов объясняет отказ без внутренних деталей и сохраняет выбор', async () => {
    remove.mockRejectedValueOnce({
      response: { status: 409, data: { errors: [{ code: 'OWNER_HAS_SHARED_DOCUMENTS', message: 'Внутренний путь' }] } },
    });
    renderPage();
    const shipment = await screen.findByRole('checkbox', { name: 'Отметить карточку ДТ №44' });
    fireEvent.click(shipment);
    fireEvent.click(screen.getByRole('button', { name: 'Удалить' }));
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
    const review = screen.getByRole('button', { name: 'Удалить' });
    fireEvent.click(review);
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Удалить выбранное' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(shipment).toBeChecked();
    expect(screen.getByText('Данные изменились. Проверьте удаление ещё раз.')).toBeVisible();
    fireEvent.click(review);
    await screen.findByRole('dialog');
    expect(preview).toHaveBeenCalledTimes(2);
  });

  it('выбирает целый процесс без повторения общих карточек и сохраняет ручной выбор при снятии', async () => {
    const group = processGroup();
    runs.mockResolvedValue({ rows: [group], total: 1 });
    preview.mockResolvedValue({
      ...previewResult,
      processNumbers: ['7'],
      runs: group.runs,
      shipments: [shared, separate],
      affectedRuns: [],
      emptiedRuns: [],
      standaloneShipments: [],
    });
    renderPage();
    const process = await screen.findByRole('checkbox', { name: 'Отметить процесс №7 целиком' });
    const first = screen.getByRole('checkbox', { name: 'Отметить ТС А 317 КМ 125' });
    const second = screen.getByRole('checkbox', { name: 'Отметить ТС М 582 РТ 25' });
    fireEvent.click(first);
    fireEvent.click(process);
    expect(first).toBeChecked();
    expect(second).toBeChecked();
    expect(second).toBeDisabled();
    expect(screen.getByText('Карточки ДТ (1)')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Карточки ДТ ТС А 317 КМ 125' }));
    const card = await screen.findByRole('checkbox', { name: 'Отметить карточку ДТ №33' });
    expect(card).toBeChecked();
    expect(card).toBeDisabled();
    fireEvent.click(process);
    expect(first).toBeChecked();
    expect(second).not.toBeChecked();
    expect(card).not.toBeChecked();
    fireEvent.click(process);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Отметить карточку ДТ №44' }));
    fireEvent.click(screen.getByRole('button', { name: 'Удалить' }));
    const dialog = await screen.findByRole('dialog');
    const selection = { processNumbers: ['7'], runIds: [], shipmentIds: ['502'] };
    expect(preview).toHaveBeenCalledWith(selection);
    await waitFor(() => expect(within(dialog).getByText(/Процессы целиком.*№7/)).toBeVisible());
    expect(remove).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Удалить выбранное' }));
    await waitFor(() => expect(remove).toHaveBeenCalledWith(selection, 'confirmed-preview'));
  });

  it('не подтверждает удаление процесса, в котором после выбора появились новые записи', async () => {
    const group = processGroup();
    runs.mockResolvedValue({ rows: [group], total: 1 });
    preview.mockResolvedValue({ ...previewResult, processNumbers: ['7'], runs: group.runs });
    renderPage();
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Отметить процесс №7 целиком' }));
    fireEvent.click(screen.getByRole('button', { name: 'Удалить' }));
    expect(await screen.findByText(/Состав процесса изменился/)).toBeVisible();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(remove).not.toHaveBeenCalled();
  });
});
