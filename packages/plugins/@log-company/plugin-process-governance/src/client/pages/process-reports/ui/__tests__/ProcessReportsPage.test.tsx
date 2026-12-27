/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProcessReport, ReportProcess } from '../../../../../shared/processReports';
import { WORKSPACE_PATH } from '../../../../../shared/workspace';
import { dateKey, reportToday } from '../../model/reportData';
import { ProcessReportsPage } from '../ProcessReportsPage';

const { client, access } = vi.hoisted(() => ({ client: { request: vi.fn() }, access: vi.fn(() => true) }));
vi.mock('@nocobase/client', () => ({
  useAPIClient: () => client,
  useAllAccessDesktopRoutes: () => ({ allAccessRoutes: [] }),
  findRouteBySchemaUid: access,
}));

const managers = [
  { id: '12', name: 'Анна' },
  { id: '98', name: 'Борис' },
];
const date = dateKey(reportToday().startOf('month'));
function processItem(number: string, invoices: number, plates: string[]): ReportProcess {
  return {
    number,
    runId: '7' + number,
    date,
    plates,
    bills: [{ id: number, number, invoiceNumber: 'INV-' + number, status: '', invoices, payments: null }],
    invoices,
    payments: 0,
    processes: 1,
    vehicles: plates.length,
    cards: 1,
  };
}
const data: ProcessReport = {
  managers,
  previous: [],
  undatedProcesses: 0,
  current: [{ date, processes: 3, vehicles: 4, cards: 3, invoices: 9000, payments: 0 }],
  groups: [
    { ...managers[0], items: [processItem('1', 1200, ['А1']), processItem('2', 800, ['А2'])] },
    { ...managers[1], items: [processItem('3', 7000, ['Б3', 'Б4'])] },
  ],
};

function renderPage() {
  render(
    <MemoryRouter>
      <ProcessReportsPage />
    </MemoryRouter>,
  );
}

describe('Отчёт по менеджерам', () => {
  afterEach(() => {
    cleanup();
    client.request.mockReset();
  });

  it('одним выбором меняет графики и порядок строк, раскрывает номера ТС и одну ссылку на процесс', async () => {
    client.request.mockResolvedValue({ data: { data } });
    renderPage();
    const table = within(await screen.findByRole('table'));
    expect(table.getAllByRole('rowheader')[0]).toHaveTextContent('Анна');
    fireEvent.click(screen.getByRole('button', { name: /Сумма инвойсов/ }));
    expect(screen.getByRole('slider', { name: 'Сумма инвойсов, $' })).toHaveAttribute(
      'aria-valuetext',
      expect.stringContaining('90 $'),
    );
    expect(screen.getByRole('slider', { name: 'Сумма инвойсов по менеджерам, $' })).toHaveAttribute(
      'aria-valuetext',
      expect.stringContaining('Борис — 70 $'),
    );
    expect(table.getAllByRole('rowheader')[0]).toHaveTextContent('Борис');
    fireEvent.click(table.getByRole('button', { name: /Борис/ }));
    expect(table.getByText('Б3, Б4')).toBeVisible();
    expect(table.getByRole('link')).toHaveAttribute(
      'href',
      WORKSPACE_PATH + '/view/lcwsrecordpopup/tab/lcwsruntab/filterbytk/73%3A0',
    );
    fireEvent.click(table.getByRole('button', { name: /Детализация сумм/ }));
    expect(table.getByText(/INV-3/)).toBeVisible();
    expect(table.getAllByRole('link')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: /Таможенные платежи/ }));
    expect(screen.getByText('Заполнено 0 из 3 ДТ')).toBeVisible();
    expect(screen.getByRole('slider', { name: 'Таможенные платежи по менеджерам, ₽' })).toBeVisible();
    expect(client.request).toHaveBeenCalledTimes(1);
  });

  it('запрашивает новый период и сразу нескольких менеджеров', async () => {
    client.request.mockResolvedValue({ data: { data } });
    renderPage();
    await screen.findByRole('table');
    const select = screen.getByRole('combobox', { name: 'Менеджеры' });
    fireEvent.mouseDown(select);
    for (const name of ['Анна', 'Борис']) {
      const option = await screen.findByTitle(name);
      fireEvent.click(option);
      await screen.findByRole('table');
    }
    expect(client.request).toHaveBeenLastCalledWith(
      expect.objectContaining({ params: expect.objectContaining({ managerIds: '12,98' }) }),
    );
    const start = screen.getByPlaceholderText('Дата начала');
    fireEvent.focus(start);
    fireEvent.click(start);
    fireEvent.click(await screen.findByText('7 дней'));
    await screen.findByRole('table');
    const today = reportToday();
    expect(client.request).toHaveBeenLastCalledWith(
      expect.objectContaining({
        params: {
          managerIds: '12,98',
          start: dateKey(today.subtract(6, 'day')),
          end: dateKey(today),
          previousStart: dateKey(today.subtract(13, 'day')),
        },
      }),
    );
  });

  it('позволяет повторить запрос и отличает ошибку от пустого периода', async () => {
    client.request
      .mockRejectedValueOnce(new Error())
      .mockResolvedValueOnce({ data: { data: { ...data, current: [], groups: [] } } });
    renderPage();
    fireEvent.click(await screen.findByText('Повторить'));
    expect(await screen.findByText('За выбранный период процессов не найдено')).toBeVisible();
  });

  it('без доступа к разделу не запрашивает финансовые данные', () => {
    access.mockReturnValueOnce(false);
    renderPage();
    expect(screen.getByText('Нет доступа к отчёту')).toBeVisible();
    expect(client.request).not.toHaveBeenCalled();
  });
});
