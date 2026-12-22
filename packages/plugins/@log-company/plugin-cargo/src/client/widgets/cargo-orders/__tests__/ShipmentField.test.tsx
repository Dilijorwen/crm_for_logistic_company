/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ShipmentField } from '../ui/ShipmentField';

const shipment = {
  id: '502',
  shipment_number: 12,
  invoice_number: 'INV-123',
  declaration_number: '10702070/011226/1234567',
  runs: [
    { run_number: 46, registration_number_input: 'А123ВС' },
    { run_number: 51, vehicle: { registration_number: 'Е944КС' } },
  ],
  chinese_client: [],
};
vi.mock('@nocobase/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@nocobase/client')>()),
  useAPIClient: () => ({}),
  useRequest: (_request: unknown, options: { ready?: boolean }) => ({
    data: 'ready' in options ? (options.ready ? shipment : undefined) : { data: [shipment], meta: { count: 1 } },
    loading: false,
  }),
}));

describe('привязка поставки', () => {
  it('показывает номер ДТ из поставки и отделяет его от сведений, ожидающих загрузки из ДТ', () => {
    render(<ShipmentField value={shipment.id} disabled />);
    expect(screen.getByText('№46 · А123ВС, №51 · Е944КС')).toBeTruthy();
    expect(screen.getByText(shipment.declaration_number)).toBeTruthy();
    expect(screen.queryByText('Курс выпуска ($)')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Данные из ДТ/ }));
    expect(screen.getByText('Курс выпуска ($)')).toBeTruthy();
    expect(screen.getByText('Курс выпуска (¥)')).toBeTruthy();
    expect(screen.queryByText(shipment.invoice_number)).toBeNull();
    expect(screen.queryByText('01.12.2026')).toBeNull();
  });

  it('only confirms the selected record, and cancels without changing the order', async () => {
    const change = vi.fn();
    render(<ShipmentField onChange={change} />);
    fireEvent.click(screen.getByRole('button', { name: 'Привязать поставку' }));
    let modal = within(await screen.findByRole('dialog'));
    expect((modal.getByRole('button', { name: /^Привязать$/ }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(modal.getByRole('radio'));
    fireEvent.click(modal.getByRole('button', { name: 'Отмена' }));
    expect(change).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Привязать поставку' }));
    modal = within(await screen.findByRole('dialog'));
    fireEvent.click(modal.getByRole('radio'));
    fireEvent.click(modal.getByRole('button', { name: /^Привязать$/ }));
    expect(change).toHaveBeenCalledWith('502');
  });
});
