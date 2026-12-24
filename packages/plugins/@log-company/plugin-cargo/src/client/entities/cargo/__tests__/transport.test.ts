/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { APIClient } from '@nocobase/client';
import { expect, it, vi } from 'vitest';
import { loadCargoTransport } from '../transport';

vi.mock(
  '@log-company/plugin-process-governance/client',
  async () => await import('../../../../../../plugin-process-governance/src/client/shared/lib/workspace-record'),
);

function fixture() {
  const workspace = vi.fn();
  const shipments = vi.fn();
  const api = {
    resource: (name: string) => ({ list: name === 'logistics_work_items' ? workspace : shipments }),
  } as unknown as APIClient;
  return { workspace, shipments, api };
}

it('получает все ТС конкретной карточки и локальный номер одним запросом для страницы заказов', async () => {
  const { workspace, shipments, api } = fixture();
  const card = {
    invoice_number: 'INV-16',
    application_number: 'ЗВ-16',
    declaration_number: 'ДТ-16',
    company_name: 'Импортёр',
    chinese_client_name: 'Клиенты А, Б',
    invoice_value: 1.25,
    customs_payments_amount: 0,
    status: 'queue',
  };
  workspace.mockResolvedValue({
    data: {
      data: [
        { id: '1:16', ...card, registration_number: 'А111', shipment_number: 160, run_number: 100 },
        { id: '1:16', ...card, registration_number: 'А111' },
        { id: '2:16', ...card, registration_number: 'Б222', transport_type: 'rail' },
        { id: '3:17', shipment_number: 170, registration_number: 'В333' },
        { id: '4:116', registration_number: 'Другая карточка' },
        { id: '5:16', registration_number: 'Вне процесса' },
      ],
      meta: { workspace: { trips: [{ number: 42, runIds: ['4', '3', '2', '1'], cardNumbers: { 16: 2 } }] } },
    },
  });
  const data = await loadCargoTransport(api, ['16', '17', '16', '0', '-1', '']);
  expect(workspace).toHaveBeenCalledOnce();
  expect(workspace).toHaveBeenCalledWith(
    expect.objectContaining({
      workspaceGroupByRun: true,
      filter: { id: { $endWith: [':16', ':17'] } },
      fields: expect.arrayContaining(['declaration_number', 'application_number', 'shipment_number', 'company_name']),
    }),
  );
  expect(shipments).not.toHaveBeenCalled();
  expect(data.size).toBe(2);
  expect(data.get('16')).toEqual({
    processNumber: 42,
    processCardNumber: 2,
    invoiceNumber: 'INV-16',
    invoiceValue: '1.25',
    customsPayments: '0',
    declarationNumber: 'ДТ-16',
    applicationNumber: 'ЗВ-16',
    chineseClientName: 'Клиенты А, Б',
    importerName: 'Импортёр',
    status: 'queue',
    vehicles: [
      { id: '2', registration_number: 'Б222', transport_type: 'rail' },
      { id: '1', registration_number: 'А111' },
    ],
  });
  expect(data.get('17')?.processCardNumber).toBeUndefined();
  expect(data.get('17')?.vehicles).toEqual([{ id: '3', registration_number: 'В333' }]);
});

it('отличает карточку без ТС от недоступной и не загружает лишние карточки', async () => {
  const { workspace, shipments, api } = fixture();
  workspace.mockRejectedValue({ response: { status: 403 } });
  shipments.mockResolvedValue({
    data: {
      data: [
        {
          id: 8,
          chinese_client: [{ name: 'Один' }, { name: 'Два' }],
          company: { name: 'Импортёр' },
          invoice_number: 'A',
        },
        { id: 9, invoice_number: 'B' },
      ],
    },
  });
  const data = await loadCargoTransport(api, ['7', '8']);
  expect(shipments).toHaveBeenCalledWith(
    expect.objectContaining({
      filter: { id: { $in: ['7', '8'] }, 'runs.id': { $notExists: true } },
      appends: ['chinese_client', 'company'],
    }),
  );
  expect([...data.keys()]).toEqual(['8']);
  expect(data.get('8')).toMatchObject({
    vehicles: [],
    chineseClientName: 'Один, Два',
    importerName: 'Импортёр',
    invoiceNumber: 'A',
  });
  shipments.mockRejectedValueOnce({ response: { status: 403 } });
  expect(await loadCargoTransport(api, ['7'])).toEqual(new Map());
});

it('не отправляет пустой запрос и передаёт ошибку загрузки для повторной попытки', async () => {
  const { workspace, shipments, api } = fixture();
  expect(await loadCargoTransport(api, [])).toEqual(new Map());
  expect(workspace).not.toHaveBeenCalled();
  expect(shipments).not.toHaveBeenCalled();
  workspace.mockRejectedValueOnce(new Error('offline'));
  await expect(loadCargoTransport(api, ['8'])).rejects.toThrow('offline');
});
