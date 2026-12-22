/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React from 'react';
import { FlowEngine } from '@nocobase/flow-engine';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { FieldModel } from '@nocobase/client';
import { beforeEach, expect, it, vi } from 'vitest';
import { ClientProfileValueModel } from '../ui/ClientProfileValueModel';
import {
  ClientProcessLinks,
  ClientProcessLinksFieldModel,
  ClientProcessPreviewModel,
} from '../ui/ClientProcessLinksFieldModel';

const clientGet = vi.fn();
const list = vi.fn();
const orders = vi.fn();
const shipments = vi.fn();
const navigateTo = vi.fn();
const api = {
  auth: { role: 'test' },
  resource: (name: string) => ({
    get: clientGet,
    list: name === 'cargo_orders' ? orders : name === 'shipments' ? shipments : list,
  }),
};
const host = {
  context: { view: { navigation: { navigateTo } } },
  flowEngine: { emitter: { on: vi.fn(), off: vi.fn() }, loadModel: vi.fn(async () => ({})) },
} as unknown as FieldModel;
vi.mock('@log-company/plugin-process-governance/client', async () => ({
  ...(await import('../../../../../../plugin-process-governance/src/client/shared/lib')),
  ...(await import(
    '../../../../../../plugin-process-governance/src/client/widgets/workspace-table/ui/ClientProcessTable'
  )),
  ...(await import(
    '../../../../../../plugin-process-governance/src/client/features/workspace-actions/model/openWorkspaceView'
  )),
}));
vi.mock('@nocobase/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@nocobase/client')>()),
  useAPIClient: () => api,
}));
vi.mock('../ui/OrderDialog', () => ({
  OrderDialog: ({ editor }: { editor: { id: string } }) => <div role="dialog">{editor.id}</div>,
}));

beforeEach(() => {
  vi.clearAllMocks();
  shipments.mockResolvedValue({ data: { data: [] } });
  list.mockResolvedValue({
    data: {
      data: [
        { id: '1:8', registration_number: 'А111', process_card_number: 1, status: 'in_work', invoice_number: 'INV-8' },
        { id: '1:9', registration_number: 'А111', process_card_number: 2, status: 'release' },
        { id: '2:8', registration_number: 'Б222', process_card_number: 1, status: 'in_work', invoice_number: 'INV-8' },
        { id: '3:10', run_number: 14, process_card_number: 1 },
        { id: '4:18', registration_number: 'Скрыто' },
      ],
      meta: {
        workspace: {
          trips: [
            { number: 42, runIds: ['4', '1', '2'] },
            { number: 43, runIds: ['3'] },
          ],
        },
      },
    },
  });
});

it('группирует процессы и ТС, открывает только видимую пару и считает общую карточку один раз', async () => {
  render(<ClientProcessLinks host={host} value={[{ id: 8 }, { id: '8' }, { id: 9 }, 10]} orders={false} />);
  const button = await screen.findByRole('button', { name: 'Процесс №42' });
  expect(button.closest('td')?.rowSpan).toBe(3);
  expect(button.closest('td')?.colSpan).toBe(1);
  expect(screen.getByText('А111').closest('td')?.rowSpan).toBe(2);
  expect(screen.getAllByText('INV-8')).toHaveLength(2);
  expect(screen.getAllByText('В работе')).toHaveLength(2);
  expect(screen.getByText('ТС №14')).toBeTruthy();
  expect(screen.queryByText('Скрыто')).toBeNull();
  expect(screen.getByText('2 процесса · 3 ТС')).toBeTruthy();
  fireEvent.click(button);
  await waitFor(() => expect(navigateTo).toHaveBeenLastCalledWith(expect.objectContaining({ filterByTk: '1:8' })));
  fireEvent.click(screen.getByText('Б222'));
  await waitFor(() => expect(navigateTo).toHaveBeenLastCalledWith(expect.objectContaining({ filterByTk: '2:8' })));
  fireEvent.click(screen.getByRole('button', { name: 'Карточка ДТ №2 А111' }));
  await waitFor(() =>
    expect(navigateTo).toHaveBeenLastCalledWith(
      expect.objectContaining({
        viewUid: 'lcwsrecordpopup',
        tabUid: 'lcwsruntab',
        filterByTk: '1:9',
      }),
    ),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Свернуть процесс №42' }));
  expect(screen.getByText('2 ТС · 2 карточки ДТ')).toBeTruthy();
  expect(screen.queryByText('А111')).toBeNull();
  expect(screen.getByText('ТС №14')).toBeTruthy();
  fireEvent.click(screen.getByText('Свернуть все'));
  expect(screen.queryByText('ТС №14')).toBeNull();
  fireEvent.click(screen.getByText('Развернуть все'));
  expect(screen.getByText('Б222')).toBeTruthy();
  expect(list).toHaveBeenCalledWith(
    expect.objectContaining({ workspaceGroupByRun: true, filter: { id: { $endWith: [':8', ':9', ':10'] } } }),
  );
});

it('в поле FlowEngine не выдаёт отсутствие прав на процессы за отсутствие привязки', async () => {
  orders.mockResolvedValue({ data: { data: [{ id: 33, shipment_id: 8 }] } });
  list.mockRejectedValueOnce({ response: { status: 403 } });
  shipments.mockRejectedValueOnce({ response: { status: 403 } });
  const engine = new FlowEngine();
  engine.registerModels({ ClientProcessLinksFieldModel });
  const field = engine.createModel<ClientProcessLinksFieldModel>({
    use: 'ClientProcessLinksFieldModel',
    props: { orders: true, value: [{ id: 33 }, { id: 34 }] },
  });
  field.context.defineProperty('record', { value: { id: 1 } });
  render(field.render());
  expect(await screen.findByText('КГ-33')).toBeTruthy();
  expect(screen.queryByText('КГ-34')).toBeNull();
  expect(screen.getByText('Заказы без доступного процесса')).toBeTruthy();
  expect(screen.queryByText('Заказы без привязки')).toBeNull();
  expect(screen.queryByText('Карточки ДТ без привязки')).toBeNull();
});

it('показывает отдельно непривязанные ДТ китайца и открывает инвойс без ТС', async () => {
  shipments.mockResolvedValue({
    data: {
      data: [
        { id: 20, invoice_number: 'INV-20', status: 'queue', createdAt: '2026-10-12T10:00:00Z' },
        { id: 21 },
        { id: 22, invoice_number: 'Чужая ДТ' },
      ],
    },
  });
  render(<ClientProcessLinks host={host} value={[8, 20, 21, 23]} orders={false} />);
  expect(await screen.findByText('Карточки ДТ без привязки')).toBeTruthy();
  expect(screen.getByText('А111')).toBeTruthy();
  expect(screen.getByText('Без инвойса')).toBeTruthy();
  expect(screen.getByText('В очереди')).toBeTruthy();
  expect(screen.getByText('Часть связей клиента недоступна')).toBeTruthy();
  expect(screen.queryByText('Чужая ДТ')).toBeNull();
  expect(shipments).toHaveBeenCalledWith(
    expect.objectContaining({ filter: { id: { $in: ['20', '21', '23'] }, 'runs.id': { $notExists: true } } }),
  );
  fireEvent.click(screen.getByText('INV-20'));
  await waitFor(() =>
    expect(navigateTo).toHaveBeenCalledWith({
      viewUid: 'lcwsshippagepopup',
      tabUid: 'lcwsshipmentfulltab',
      filterByTk: '20',
      sourceId: undefined,
    }),
  );
});

it('оставляет заказы одной ДТ в одной строке и отдельно показывает заказы без привязки', async () => {
  orders.mockResolvedValue({
    data: {
      data: [
        { id: 24, shipment_id: 9 },
        { id: 25, shipment_id: null, status: 'calculation' },
        { id: 26, shipment_id: 9 },
        { id: 27, shipment_id: 20 },
      ],
    },
  });
  shipments.mockResolvedValue({ data: { data: [{ id: 20, invoice_number: 'INV-20' }] } });
  render(<ClientProcessLinks host={host} value={[24, 25, 26, 27]} orders />);
  expect(await screen.findByText('Заказы без привязки')).toBeTruthy();
  expect(screen.getByText('КГ-24').closest('td')).toBe(screen.getByText('КГ-26').closest('td'));
  expect(screen.getByText('КГ-27').closest('tr')).toBe(screen.getByText('INV-20').closest('tr'));
  expect(screen.getByText('На расчёте')).toBeTruthy();
  expect(screen.queryByText('Б222')).toBeNull();
  fireEvent.click(screen.getByText('КГ-25'));
  expect(screen.getByRole('dialog').textContent).toBe('25');
  expect(navigateTo).not.toHaveBeenCalled();
});

it('собирает один процесс из нескольких пакетов и не добавляет строки чужого клиента', async () => {
  const page = (id: string, number: number) => ({
    data: {
      data: [{ id: '1:' + id, registration_number: 'А111', process_card_number: number }],
      meta: { workspace: { trips: [{ number: 42, runIds: ['1'] }] } },
    },
  });
  list.mockResolvedValueOnce(page('1', 1)).mockResolvedValueOnce(page('51', 2));
  render(<ClientProcessLinks host={host} value={Array.from({ length: 51 }, (_, i) => i + 1)} orders={false} />);
  expect((await screen.findByText('А111')).closest('td')?.rowSpan).toBe(2);
  expect(screen.getByText('1 процесс · 1 ТС')).toBeTruthy();
  expect(list).toHaveBeenCalledTimes(2);
});

it.each([false, true])('в редакторе показывает связи без переходов в редактирование (заказы %s)', async (russian) => {
  const name = russian ? 'cargo_orders' : 'shipments';
  clientGet.mockResolvedValue({ data: { data: { id: 123, [name]: [{ id: 8 }, { id: 20 }] } } });
  orders.mockResolvedValue({
    data: {
      data: [
        { id: 8, shipment_id: 8 },
        { id: 20, shipment_id: null, status: 'calculation' },
      ],
    },
  });
  shipments.mockResolvedValue({ data: { data: [{ id: 20, invoice_number: 'INV-20', status: 'queue' }] } });
  const engine = new FlowEngine();
  engine.registerModels({ ClientProcessPreviewModel });
  const field = engine.createModel<ClientProcessPreviewModel>({
    use: 'ClientProcessPreviewModel',
    props: { orders: russian },
  });
  const refresh = vi.fn();
  field.context.defineProperty('resource', { value: { refresh } });
  field.context.defineProperty('view', { value: { inputArgs: { filterByTk: '123' }, navigation: { navigateTo } } });
  render(<>{field.render()}</>);
  expect((await screen.findByText('№42')).closest('td')?.rowSpan).toBe(2);
  expect(clientGet).toHaveBeenCalledWith({ filterByTk: '123', appends: [name] });
  expect(screen.getByText('Б222')).toBeTruthy();
  expect(screen.getAllByText('№1')).toHaveLength(2);
  expect(screen.getByText(russian ? 'КГ-20' : 'INV-20')).toBeTruthy();
  for (const label of ['№42', 'А111', '№1', russian ? 'КГ-8' : 'INV-20']) {
    const target = screen.getAllByText(label)[0];
    expect(target.closest('a,button,input')).toBeNull();
    fireEvent.click(target);
  }
  expect(navigateTo).not.toHaveBeenCalled();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(refresh).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Свернуть все'));
  expect(screen.getByText('2 ТС · 1 карточка ДТ')).toBeTruthy();
  fireEvent.click(screen.getByText('Развернуть все'));
  expect(screen.getByText('Б222')).toBeTruthy();
});

it('не показывает чужие связи при несовпадении идентификатора клиента', async () => {
  clientGet.mockResolvedValue({ data: { data: { id: 99, shipments: [{ id: 8 }] } } });
  render(<ClientProcessLinks host={host} previewClientId="123" orders={false} />);
  expect(await screen.findByText('Часть связей клиента недоступна')).toBeTruthy();
  expect(list).not.toHaveBeenCalled();
});

it('выводит заголовок, активность и контакты в карточке вместо стандартных значений', () => {
  const engine = new FlowEngine();
  engine.registerModels({ ClientProfileValueModel });
  const fields = { name: 'Клиент', is_active: true, contact_info: 'Контактное лицо', comment: 'Комментарий клиента' };
  for (const [fieldPath, value] of Object.entries(fields)) {
    const field = engine.createModel<ClientProfileValueModel>({ use: 'ClientProfileValueModel', props: { value } });
    field.context.defineProperty('fieldPath', { value: fieldPath });
    render(<>{field.render()}</>);
  }
  expect(screen.getByRole('heading', { name: 'Клиент' })).toBeTruthy();
  expect(screen.getByText(/Активен/)).toBeTruthy();
  expect(screen.getByText('Контактное лицо')).toBeTruthy();
  expect(screen.getByText('Комментарий клиента')).toBeTruthy();
});

it('не запрашивает пустые связи и позволяет повторить запрос при смене клиента', async () => {
  list.mockRejectedValueOnce(new Error('offline'));
  const { rerender } = render(<ClientProcessLinks host={host} value={[]} orders={false} />);
  expect(screen.getByText('Нет связанных процессов')).toBeTruthy();
  expect(list).not.toHaveBeenCalled();
  rerender(<ClientProcessLinks host={host} value={[8]} orders={false} />);
  fireEvent.click(await screen.findByText('Повторить'));
  expect(await screen.findByText('А111')).toBeTruthy();
  rerender(<ClientProcessLinks host={host} value={[10]} orders={false} />);
  expect(screen.queryByText('А111')).toBeNull();
  expect(await screen.findByText('ТС №14')).toBeTruthy();
});
