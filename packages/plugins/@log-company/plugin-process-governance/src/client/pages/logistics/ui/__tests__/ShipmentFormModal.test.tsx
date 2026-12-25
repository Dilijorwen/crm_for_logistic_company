/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { APIClient } from '@nocobase/client';
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LogisticsService, normalizeShipment } from '../../api/LogisticsService';
import { ShipmentFormModal } from '../ShipmentFormModal';

const shipment = normalizeShipment({
  id: '42',
  shipment_number: 14,
  status: 'in_work',
  chinese_client: [{ id: '7', name: 'Клиент' }],
  company: { id: '10', name: 'Компания' },
  contract_record: { id: '11', name: 'Договор' },
  invoice_value: 0,
  customs_warehouse: { id: '12', name: 'Склад СВХ' },
  customs_warehouse_storage_date: '2026-10-25',
  additional_check_response_deadline: '2026-11-02',
  additional_check_response_deadline_60_days: '2026-12-24',
});

function setup(canSave = true, initialShipment: typeof shipment | null = shipment) {
  const create = vi.fn().mockResolvedValue({ data: { data: { id: '90', shipment_number: 15 } } });
  const update = vi.fn().mockResolvedValue(undefined);
  const api = { resource: () => ({ update, create }) } as unknown as APIClient;
  const onSaved = vi.fn().mockResolvedValue(undefined);
  const onClose = vi.fn();
  const service = new LogisticsService(api);
  const modal = (open: boolean) => (
    <ShipmentFormModal
      open={open}
      shipment={initialShipment}
      canSave={canSave}
      service={service}
      referenceData={{
        chineseClients: shipment.chineseClients,
        companies: [
          { id: '10', label: 'Компания' },
          { id: '20', label: 'Другая компания' },
        ],
        contracts: [{ id: '11', label: 'Договор', companyIds: ['10'] }],
        customsWarehouses: [{ id: '12', label: 'Склад СВХ' }],
        departureCities: [],
        users: [],
        declarants: [],
      }}
      onClose={onClose}
      onSaved={onSaved}
    />
  );
  const { rerender } = render(modal(true));
  const setOpen = (open: boolean) => rerender(modal(open));
  return { update, create, onClose, onSaved, setOpen, save: screen.getByRole('button', { name: 'Сохранить' }) };
}

function pendingRequest() {
  let complete!: () => void;
  let fail!: () => void;
  const promise = new Promise<void>((resolve, reject) => {
    complete = resolve;
    fail = () => reject(new Error('offline'));
  });
  return { promise, complete, fail };
}

describe('ShipmentFormModal', () => {
  afterEach(cleanup);

  it('keeps the form read-only without permission to save', () => {
    const { update, save } = setup(false);
    expect(screen.getByLabelText('Номер инвойса')).toBeDisabled();
    expect(screen.getByLabelText('Контракт')).toBeDisabled();
    expect(save).toBeDisabled();
    fireEvent.click(save);
    expect(update).not.toHaveBeenCalled();
  });

  it('prevents a second submit, closing and editing until saving finishes', async () => {
    const { update, onClose, onSaved, save } = setup();
    const request = pendingRequest();
    update.mockReturnValueOnce(request.promise);
    fireEvent.click(save);
    expect(save).toBeDisabled();
    fireEvent.click(save);
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(screen.getByLabelText('Номер инвойса')).toBeDisabled();
    expect(screen.getByLabelText('Контракт')).toBeDisabled();
    const cancel = screen.getByRole('button', { name: 'Отмена' });
    expect(cancel).toBeDisabled();
    fireEvent.click(cancel);
    expect(onClose).not.toHaveBeenCalled();
    await act(async () => request.complete());
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText('Номер инвойса')).toBeEnabled();
    fireEvent.click(cancel);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it.each(['complete', 'fail'] as const)('ignores a previous save after reopening the form (%s)', async (result) => {
    const { update, onSaved, setOpen, save } = setup();
    const request = pendingRequest();
    update.mockReturnValueOnce(request.promise);
    fireEvent.click(save);
    await waitFor(() => expect(update).toHaveBeenCalledOnce());
    setOpen(false);
    setOpen(true);
    const invoice = screen.getByLabelText('Номер инвойса');
    expect(invoice).toBeEnabled();
    fireEvent.change(invoice, { target: { value: 'INV-NEW' } });
    const currentRequest = pendingRequest();
    update.mockReturnValueOnce(currentRequest.promise);
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    await waitFor(() => expect(update).toHaveBeenCalledTimes(2));
    await act(async () => request[result]());
    expect(onSaved).not.toHaveBeenCalled();
    expect(screen.queryByText('Не удалось сохранить поставку')).not.toBeInTheDocument();
    expect(invoice).toBeDisabled();
    expect(invoice).toHaveValue('INV-NEW');
    await act(async () => currentRequest.complete());
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenLastCalledWith({
      filterByTk: '42',
      values: expect.objectContaining({ invoice_number: 'INV-NEW' }),
    });
  });

  it('requires a client and a company on create and reports the new shipment', async () => {
    const { create, onSaved, save } = setup(true, null);
    fireEvent.click(save);
    expect(await screen.findByText('Выберите нашу компанию')).toBeInTheDocument();
    expect(screen.getByText('Выберите хотя бы одного китайского клиента')).toBeInTheDocument();
    expect(create).not.toHaveBeenCalled();
    fireEvent.mouseDown(screen.getByLabelText('Китайские клиенты'));
    fireEvent.click(await screen.findByText('Клиент'));
    fireEvent.mouseDown(screen.getByLabelText('Наша компания'));
    fireEvent.click(await screen.findByText('Компания'));
    fireEvent.mouseDown(screen.getByLabelText('Статус'));
    fireEvent.click(await screen.findByText('В работе'));
    fireEvent.click(save);
    await waitFor(() =>
      expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ id: '90', shipmentNumber: 15 })),
    );
    expect(create).toHaveBeenCalledWith({
      values: expect.objectContaining({
        chinese_client: ['7'],
        company: { id: '10' },
        status: 'in_work',
        customs_warehouse: null,
        customs_warehouse_storage_date: null,
      }),
    });
  });

  it('preserves the shipment and customs details when saving from the initial tab', async () => {
    const { update, onSaved, save } = setup();
    fireEvent.change(screen.getByLabelText('Номер инвойса'), { target: { value: 'INV-32' } });
    fireEvent.click(save);
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(null));
    expect(update).toHaveBeenCalledWith({
      filterByTk: '42',
      values: expect.objectContaining({
        chinese_client: ['7'],
        company: { id: '10' },
        contract_record: { id: '11' },
        invoice_number: 'INV-32',
        invoice_value: 0,
        status: undefined,
      }),
    });
    const payload: unknown = JSON.parse(JSON.stringify(update.mock.calls[0][0].values));
    for (const field of [
      'customs_warehouse',
      'customs_warehouse_storage_date',
      'additional_check_response_deadline',
      'additional_check_response_deadline_60_days',
      'ntm_certificate_goods',
      'documents_in_badis',
      'status',
    ]) {
      expect(payload).not.toHaveProperty(field);
    }
  });

  it('clears an existing customs scheme when the user explicitly removes it', async () => {
    const { update, onSaved, save } = setup(true, { ...shipment, customsScheme: 'operator' });
    const clear = screen.getByLabelText('Таможенная схема').closest('.ant-select')?.querySelector('.ant-select-clear');
    if (!clear) throw new Error('Missing customs scheme clear button');
    fireEvent.mouseDown(clear);
    fireEvent.click(save);
    await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
    const payload: unknown = JSON.parse(JSON.stringify(update.mock.calls[0][0].values));
    expect(payload).toHaveProperty('customs_scheme', null);
  });

  it('submits registered customs values and distinguishes clearing them from not opening the tab', async () => {
    const { update, onSaved, save } = setup();
    fireEvent.click(screen.getByRole('tab', { name: 'Оформление' }));
    expect(await screen.findByDisplayValue('25.10.2026')).toBeInTheDocument();
    fireEvent.click(save);
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(update).toHaveBeenCalledWith({
      filterByTk: '42',
      values: expect.objectContaining({
        customs_warehouse: { id: '12' },
        customs_warehouse_storage_date: '2026-10-25',
        additional_check_response_deadline: '2026-11-02',
        additional_check_response_deadline_60_days: '2026-12-24',
      }),
    });
    const warehouse = screen.getByLabelText('СВХ').closest('.ant-select')?.querySelector('.ant-select-clear');
    if (!warehouse) throw new Error('Missing warehouse clear button');
    fireEvent.mouseDown(warehouse);
    for (const date of ['25.10.2026', '02.11.2026', '24.12.2026']) {
      const clear = screen.getByDisplayValue(date).closest('.ant-picker')?.querySelector('.ant-picker-clear');
      if (!clear) throw new Error('Missing date clear button');
      fireEvent.click(clear);
    }
    fireEvent.click(save);
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(2));
    expect(update).toHaveBeenLastCalledWith({
      filterByTk: '42',
      values: expect.objectContaining({
        customs_warehouse: null,
        customs_warehouse_storage_date: null,
        additional_check_response_deadline: null,
        additional_check_response_deadline_60_days: null,
      }),
    });
  });

  it('drops an incompatible contract after switching companies and allows retrying a failed save', async () => {
    const { update, onSaved, save } = setup();
    update.mockRejectedValueOnce({ response: { data: { message: 'Повторите сохранение' } } });
    fireEvent.mouseDown(screen.getByLabelText('Наша компания'));
    fireEvent.click(await screen.findByText('Другая компания'));
    fireEvent.click(save);
    expect(await screen.findByText('Повторите сохранение')).toBeInTheDocument();
    expect(onSaved).not.toHaveBeenCalled();
    fireEvent.click(save);
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(null));
    expect(update).toHaveBeenLastCalledWith({
      filterByTk: '42',
      values: expect.objectContaining({ company: { id: '20' }, contract_record: null }),
    });
  });
});
