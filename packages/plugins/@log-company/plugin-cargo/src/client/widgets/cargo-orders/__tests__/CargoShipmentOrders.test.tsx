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
import { App } from 'antd';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CargoOrders, CargoShipmentOrders } from '../ui/CargoOrders';
import { CargoWorkspace } from '../ui/CargoWorkspace';

const shipmentId = '510';
const orders = [
  { id: 21, shipment_id: shipmentId, goods: [{ name: 'Лампа', quantity: 1 }] },
  { id: 22, shipment_id: shipmentId, goods: [{ name: 'Стол', quantity: 2 }] },
];
const list = vi.fn();
const get = vi.fn();
const update = vi.fn();
const bindToShipment = vi.fn();
const createOrder = vi.fn();
const resource = vi.fn((name: string) => {
  if (name === 'cargo_orders') return { list, get, update, create: createOrder, bindToShipment };
  if (name === 'logistics_work_items') {
    const data = {
      data: [{ id: '1:510', process_card_number: 1 }],
      meta: { workspace: { trips: [{ number: 42, runIds: ['1'] }] } },
    };
    return { list: async (): Promise<{ data: typeof data }> => ({ data }) };
  }
  if (name === 'russian_clients' || name === 'our_companies') {
    const record = name === 'russian_clients' ? { id: '32', name: 'ИП Петров' } : { id: '3', name: 'ООО Вектор' };
    return {
      list: async (): Promise<{ data: { data: (typeof record)[]; meta: { count: number } } }> => ({
        data: { data: [record], meta: { count: 1 } },
      }),
      get: async (): Promise<{ data: { data: typeof record } }> => ({ data: { data: record } }),
    };
  }
  if (name === 'shipments') return { get: async () => ({ data: { data: { id: shipmentId, shipment_number: 8 } } }) };
  throw new Error('Неожиданный ресурс: ' + name);
});
const checkRole = vi.fn();
const api = { auth: { role: 'cargo', token: 'test-session' }, resource, request: checkRole };
const engine = new FlowEngine();
engine.context.defineProperty('api', { value: api });
const app = { flowEngine: engine, context: engine.context, getComponent: () => undefined };
let readableShipmentField: string | null;
function roleResponse(editable = false, extraFields: string[] = []) {
  const fields = ['goods', ...(readableShipmentField ? [readableShipmentField] : []), ...extraFields];
  return {
    data: {
      data: {
        resources: ['cargo_orders'],
        actions: { 'cargo_orders:view': { fields }, ...(editable && { 'cargo_orders:update': { fields } }) },
        actionAlias: { list: 'view' },
      },
    },
  };
}

vi.mock('@log-company/plugin-process-governance/client', async () => ({
  ...(await import('../../../../../../plugin-process-governance/src/client/shared/ui/DecimalInput')),
  ...(await import('../../../../../../plugin-process-governance/src/client/shared/ui/WorkspaceEditorHeader')),
  ...(await import('../../../../../../plugin-process-governance/src/client/shared/ui/ProcessCardSummary')),
  ...(await import('../../../../../../plugin-process-governance/src/client/shared/ui/transportIcon')),
  ...(await import('../../../../../../plugin-process-governance/src/client/shared/lib/workspace-record')),
}));
vi.mock('@nocobase/client', async (importOriginal) => ({
  DatePicker: (await importOriginal<typeof import('@nocobase/client')>()).DatePicker,
  useApp: () => app,
  useAPIClient: () => api,
  useRequest: (await import('ahooks')).useRequest,
}));

async function expandOrders(count = 2) {
  const section = await screen.findByRole('button', { name: new RegExp('Заказы карго · ' + count + '$') });
  expect(section.getAttribute('aria-expanded')).toBe('false');
  expect(screen.queryByRole('table')).toBeNull();
  fireEvent.click(section);
  expect(section.getAttribute('aria-expanded')).toBe('true');
}

function allowOrderCreation() {
  readableShipmentField = 'shipment_id';
  const role = roleResponse(true);
  checkRole.mockResolvedValue({
    data: {
      data: {
        ...role.data.data,
        actions: {
          ...role.data.data.actions,
          'cargo_orders:create': { fields: ['client_id', 'goods', 'shipment_id'] },
        },
      },
    },
  });
}

async function addOrder(action = 'Создать новый заказ') {
  const add = await screen.findByRole('button', { name: 'Добавить заказ карго' });
  await waitFor(() => expect(add).toBeEnabled());
  fireEvent.click(add);
  fireEvent.click(await screen.findByRole('menuitem', { name: action }));
}

function ProcessWithOrders({
  showOrders = true,
  shipmentIds = [shipmentId, '511'],
}: {
  showOrders?: boolean;
  shipmentIds?: string[];
}) {
  return (
    <App>
      <CargoWorkspace
        inline
        shipmentIds={shipmentIds}
        cardNumbers={{ [shipmentId]: 7, '511': 8 }}
        cards={
          new Map([
            [shipmentId, { label: 'Карточка №7', vehicle: 'А123ВС', vehicles: ['А123ВС'], invoice: 'INV-567' }],
            ['511', { label: 'Карточка №8', vehicles: ['В456АА'], invoice: 'INV-888' }],
          ])
        }
        render={(data) => (
          <>
            {data?.creation}
            <div hidden={!!data?.activeOrderId}>{showOrders && <CargoShipmentOrders shipmentId={shipmentId} />}</div>
            {data?.editor}
          </>
        )}
      />
    </App>
  );
}

describe('заказы карго в карточке поставки', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    list.mockReset();
    api.auth.role = 'cargo';
    checkRole.mockImplementation(async () => roleResponse());
    list.mockResolvedValue({ data: { data: orders, meta: { count: orders.length } } });
    get.mockResolvedValue({ data: { data: orders[1], meta: { allowedActions: { update: [] } } } });
  });

  it('загружает один список для нескольких карточек и скрывает закрытые поля и чужие заказы', async () => {
    readableShipmentField = 'shipment_id';
    list.mockResolvedValueOnce({
      data: {
        data: [
          { ...orders[0], client: { name: 'Скрытый клиент' }, status: 'issued' },
          orders[1],
          { id: 45, shipment_id: '511' },
          { id: 46, shipment_id: '999' },
        ],
        meta: { count: 4 },
      },
    });
    render(
      <CargoWorkspace
        shipmentIds={['510', '511', '510']}
        render={(data) => (
          <>
            <CargoShipmentOrders shipmentId={shipmentId} />
            <span>{data?.byShipment.get('511')?.[0]?.label}</span>
            <span>{data?.byShipment.get('999')?.[0]?.label}</span>
          </>
        )}
      />,
    );
    expect(await screen.findByText('КГ-21')).toBeTruthy();
    expect(screen.getByText('КГ-22')).toBeTruthy();
    expect(screen.getByText('КГ-45')).toBeTruthy();
    expect(screen.queryByText(/КГ-46|Скрытый клиент|Выдан|Добавить заказ карго/)).toBeNull();
    expect(list).toHaveBeenCalledOnce();
    expect(list).toHaveBeenCalledWith(
      expect.objectContaining({
        fields: ['id', 'shipment_id'],
        appends: [],
        filter: { shipment_id: { $in: ['510', '511'] } },
      }),
    );
    fireEvent.click(screen.getByText('КГ-22'));
    expect(await screen.findByRole('dialog', { name: 'Заказ КГ-22' })).toBeTruthy();
  });

  it('загружает все страницы заказов и показывает повторную попытку после ошибки', async () => {
    readableShipmentField = 'shipment_id';
    const first = Array.from({ length: 100 }, (_, index) => ({ id: index + 1, shipment_id: shipmentId }));
    list
      .mockRejectedValueOnce(new Error('Ошибка сети'))
      .mockResolvedValueOnce({ data: { data: first, meta: { count: 101 } } })
      .mockResolvedValueOnce({ data: { data: [{ id: 101, shipment_id: shipmentId }], meta: { count: 101 } } });
    render(
      <CargoWorkspace
        shipmentIds={[shipmentId]}
        render={(data) => (
          <>
            {data?.retry && <button onClick={data.retry}>Повторить</button>}
            <output>{data?.byShipment.get(shipmentId)?.length}</output>
          </>
        )}
      />,
    );
    fireEvent.click(await screen.findByText('Повторить'));
    expect(await screen.findByText('101')).toBeTruthy();
    expect(list).toHaveBeenCalledTimes(3);
    expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2 }));
  });

  it('не заменяет данные текущей страницы запоздалым ответом предыдущей', async () => {
    readableShipmentField = 'shipment_id';
    let finish!: () => void;
    list.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = () => resolve({ data: { data: orders, meta: { count: 2 } } });
        }),
    );
    list.mockResolvedValueOnce({ data: { data: [{ id: '88', shipment_id: '515' }], meta: { count: 1 } } });
    const page = (id: string) => (
      <CargoWorkspace
        shipmentIds={[id]}
        render={(data) => <>{[...(data?.byShipment.values() ?? [])].flat().map((order) => order.label)}</>}
      />
    );
    const view = render(page('510'));
    await waitFor(() => expect(list).toHaveBeenCalledOnce());
    view.rerender(page('515'));
    expect(await screen.findByText('КГ-88')).toBeTruthy();
    await act(async () => finish());
    expect(screen.queryByText(/КГ-21/)).toBeNull();
    expect(screen.getByText('КГ-88')).toBeTruthy();
  });

  it('при отсутствии прав не запрашивает заказы для таблицы и графа', async () => {
    readableShipmentField = null;
    render(
      <CargoWorkspace
        shipmentIds={[shipmentId]}
        render={(data) => (
          <>
            {data && <span>Карго</span>}
            <CargoShipmentOrders shipmentId={shipmentId} />
          </>
        )}
      />,
    );
    await waitFor(() => expect(checkRole).toHaveBeenCalled());
    expect(screen.queryByText(/Карго|карго/)).toBeNull();
    expect(list).not.toHaveBeenCalled();
  });

  it('предлагает создать заказ для пустой карточки с правами на создание и привязку', async () => {
    checkRole.mockImplementation(async () => ({ data: { data: { allowAll: true } } }));
    list.mockResolvedValueOnce({ data: { data: [], meta: { count: 0 } } });
    render(
      <CargoWorkspace
        shipmentIds={[shipmentId]}
        cardNumbers={{ [shipmentId]: 7 }}
        render={() => <CargoShipmentOrders shipmentId={shipmentId} />}
      />,
    );
    await addOrder();
    expect(await screen.findByRole('dialog', { name: 'Новый заказ карго · Карточка №7' })).toBeTruthy();
  });

  it('в процессе сразу показывает только заказы выбранной карточки и суммы поступлений без запросов по одному заказу', async () => {
    checkRole.mockResolvedValue({ data: { data: { allowAll: true } } });
    const rows = [
      {
        ...orders[0],
        client_id: '32',
        client: { name: 'Лишняя подпись' },
        status: 'transit',
        billed_rub: '2377.07',
        payments: [{ amount: '987.65' }, { amount: '12.42' }],
      },
      { ...orders[1], shipment_id: '511' },
    ];
    list.mockResolvedValueOnce({ data: { data: rows, meta: { count: rows.length } } });
    const { container } = render(<ProcessWithOrders />);
    expect(await screen.findByText(/КГ-21/)).toBeVisible();
    expect(container).toHaveTextContent('ИП Петров');
    expect(container).not.toHaveTextContent('Лишняя подпись');
    expect(container).toHaveTextContent('В пути');
    expect(container).toHaveTextContent('2 377,07 ₽');
    expect(container).toHaveTextContent('1 000,07 ₽');
    expect(container).not.toHaveTextContent('КГ-22');
    expect(list).toHaveBeenCalledOnce();
    expect(list).toHaveBeenCalledWith(
      expect.objectContaining({ fields: expect.arrayContaining(['billed_rub', 'payments']) }),
    );
    expect(get).not.toHaveBeenCalled();
  });

  it('привязывает несколько свободных заказов без создания и сохраняет выбор при ошибке', async () => {
    readableShipmentField = 'shipment_id';
    checkRole.mockImplementation(async () => roleResponse(true));
    const free = [
      { id: 33, shipment_id: null },
      { id: 34, shipment_id: null },
    ];
    list
      .mockResolvedValueOnce({ data: { data: [], meta: { count: 0 } } })
      .mockResolvedValueOnce({ data: { data: [...free, orders[0]], meta: { count: 3 } } });
    bindToShipment
      .mockRejectedValueOnce({ response: { status: 409 } })
      .mockResolvedValueOnce({ data: { data: { count: 2 } } });
    render(<ProcessWithOrders />);
    const add = await screen.findByRole('button', { name: 'Добавить заказ карго' });
    await waitFor(() => expect(add).toBeEnabled());
    fireEvent.click(add);
    expect(await screen.findByRole('menuitem', { name: 'Создать новый заказ' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    fireEvent.click(screen.getByRole('menuitem', { name: 'Привязать существующие заказы' }));
    fireEvent.click(await screen.findByRole('checkbox', { name: 'КГ-33' }));
    // Ant's fixed header waits for column measurements, which jsdom does not provide.
    const picker = within(screen.getByRole('dialog', { name: 'Привязать существующие заказы' }));
    expect(picker.getByText('Номер заказа').closest('th')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox', { name: 'КГ-34' }));
    expect(screen.getByRole('checkbox', { name: 'КГ-21' })).toBeDisabled();
    expect(list).toHaveBeenLastCalledWith(
      expect.objectContaining({
        fields: ['id', 'shipment_id'],
        appends: [],
        filter: { shipment_id: { $empty: true } },
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Привязать' }));
    expect(await screen.findByText(/уже привязан/)).toBeVisible();
    expect(screen.getByRole('checkbox', { name: 'КГ-33' })).toBeChecked();
    list.mockResolvedValueOnce({
      data: { data: free.map((item) => ({ ...item, shipment_id: shipmentId })), meta: { count: 2 } },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Привязать' }));
    expect(await screen.findByRole('button', { name: 'КГ-34' })).toBeVisible();
    expect(bindToShipment).toHaveBeenCalledTimes(2);
    expect(bindToShipment).toHaveBeenCalledWith({ values: { shipmentId, orderIds: ['33', '34'] } });
    expect(createOrder).not.toHaveBeenCalled();
  });

  it('сохраняет выбор между запросами и не привязывает заказы при отмене', async () => {
    allowOrderCreation();
    list
      .mockResolvedValueOnce({ data: { data: [], meta: { count: 0 } } })
      .mockResolvedValueOnce({ data: { data: [{ id: 31 }], meta: { count: 1 } } })
      .mockResolvedValueOnce({ data: { data: [{ id: 32 }], meta: { count: 1 } } });
    render(<ProcessWithOrders />);
    await addOrder('Привязать существующие заказы');
    fireEvent.click(await screen.findByRole('checkbox', { name: 'КГ-31' }));
    const search = screen.getByLabelText('Поиск свободных заказов');
    fireEvent.change(search, { target: { value: 'КГ-32' } });
    fireEvent.keyDown(search, { key: 'Enter', keyCode: 13 });
    fireEvent.click(await screen.findByRole('checkbox', { name: 'КГ-32' }));
    await waitFor(() => expect(screen.getByText('Выбрано заказов: 2 из 200')).toBeVisible());
    expect(list).toHaveBeenLastCalledWith(
      expect.objectContaining({
        filter: { shipment_id: { $empty: true }, $or: [{ id: '32' }] },
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Отмена' }));
    expect(bindToShipment).not.toHaveBeenCalled();
  });

  it('передаёт созданный и выбранный заказ черновику ДТ без запросов на запись', async () => {
    allowOrderCreation();
    const onChange = vi.fn();
    const onEditing = vi.fn();
    list.mockResolvedValueOnce({ data: { data: [{ id: 37 }], meta: { count: 1 } } });
    render(
      <App>
        <CargoWorkspace
          inline
          shipmentIds={[]}
          render={(data) =>
            data?.renderDraft?.({
              orderIds: ['35'],
              orders: [],
              onChange,
              onEditing,
            })
          }
        />
      </App>,
    );
    expect(await screen.findByText('КГ-35')).toBeVisible();
    await addOrder('Привязать существующие заказы');
    fireEvent.click(await screen.findByRole('checkbox', { name: 'КГ-37' }));
    fireEvent.click(screen.getByRole('button', { name: 'Добавить к карточке ДТ' }));
    expect(onChange).toHaveBeenCalledWith(['35', '37'], []);
    await addOrder();
    fireEvent.change(await screen.findByLabelText('Товар'), { target: { value: 'Светильник' } });
    expect(onEditing).toHaveBeenLastCalledWith(true);
    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Клиент' }));
    fireEvent.click(await screen.findByText('ИП Петров'));
    fireEvent.click(screen.getByRole('button', { name: 'Добавить к карточке ДТ' }));
    await waitFor(() =>
      expect(onChange).toHaveBeenCalledWith(
        ['35'],
        [{ client_id: '32', goods: [{ name: 'Светильник', quantity: 1 }] }],
      ),
    );
    expect(onEditing).toHaveBeenLastCalledWith(false);
    expect(bindToShipment).not.toHaveBeenCalled();
    expect(createOrder).not.toHaveBeenCalled();
  });

  it('в процессе скрывает закрытые суммы и открывает заказ без диалога с одним возвратом к ДТ и ТС', async () => {
    readableShipmentField = 'shipment_id';
    const row = { ...orders[1], billed_rub: '725.58', payments: [{ amount: '158.79' }] };
    list.mockResolvedValueOnce({ data: { data: [row], meta: { count: 1 } } });
    const { container } = render(<ProcessWithOrders />);
    const select = await screen.findByText(/КГ-22/);
    expect(container).not.toHaveTextContent(/Выставлено|Получено|725,58|158,79|Добавить заказ карго/);
    expect(list).toHaveBeenCalledWith(expect.objectContaining({ fields: ['id', 'shipment_id'] }));
    fireEvent.click(select);
    expect(await screen.findByRole('textbox', { name: 'Товар' })).toHaveValue('Стол');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(
      screen.queryByRole('button', { name: /Назад|Закрыть заказ|Сохранить заказ|Сохранить изменения/ }),
    ).toBeNull();
    expect(container).toHaveTextContent('Карточка №7');
    expect(container).toHaveTextContent('INV-567');
    expect(container).not.toHaveTextContent('INV-888');
    fireEvent.click(screen.getByRole('button', { name: /Вернуться к ДТ и ТС/ }));
    expect(screen.queryByRole('button', { name: /Вернуться к ДТ и ТС/ })).toBeNull();
    expect(screen.getByText(/КГ-22/)).toBeVisible();
  });

  it('сохраняет правки в памяти при возврате к карточке ДТ без автоматического сохранения заказа', async () => {
    readableShipmentField = 'shipment_id';
    checkRole.mockImplementation(async () => roleResponse(true));
    get.mockResolvedValue({ data: { data: orders[1], meta: { allowedActions: { update: [22] } } } });
    render(<ProcessWithOrders />);
    fireEvent.click(await screen.findByRole('button', { name: 'КГ-22' }));
    const goods = await screen.findByRole('textbox', { name: 'Товар' });
    expect(goods).toBeEnabled();
    const save = screen.getByRole('button', { name: 'Сохранить изменения' });
    expect(save.compareDocumentPosition(goods) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.change(goods, { target: { value: 'Стол складной' } });
    expect(goods).toHaveValue('Стол складной');
    fireEvent.click(screen.getByRole('button', { name: /Вернуться к ДТ и ТС/ }));
    fireEvent.click(screen.getByRole('button', { name: 'КГ-22' }));
    expect(await screen.findByRole('textbox', { name: 'Товар' })).toHaveValue('Стол складной');
    expect(update).not.toHaveBeenCalled();
  });

  it('помнит введённые товары и их исходные значения после отвязки и возврата последней ДТ', async () => {
    readableShipmentField = 'shipment_id';
    checkRole.mockImplementation(async () => roleResponse(true));
    get.mockResolvedValue({ data: { data: orders[1], meta: { allowedActions: { update: [22] } } } });
    update.mockResolvedValueOnce({ data: { data: [{ id: 22 }] } });
    const { rerender } = render(<ProcessWithOrders shipmentIds={[shipmentId]} />);
    fireEvent.click(await screen.findByRole('button', { name: 'КГ-22' }));
    fireEvent.change(await screen.findByRole('textbox', { name: 'Товар' }), { target: { value: 'Стол складной' } });
    fireEvent.click(screen.getByRole('button', { name: /Вернуться к ДТ и ТС/ }));

    rerender(<ProcessWithOrders shipmentIds={[]} showOrders={false} />);
    expect(screen.queryByRole('textbox', { name: 'Товар' })).toBeNull();
    rerender(<ProcessWithOrders shipmentIds={[shipmentId]} />);
    fireEvent.click(await screen.findByRole('button', { name: 'КГ-22' }));
    expect(await screen.findByRole('textbox', { name: 'Товар' })).toHaveValue('Стол складной');
    expect(update).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить изменения' }));
    await waitFor(() =>
      expect(update).toHaveBeenCalledWith({
        filterByTk: 22,
        filter: { shipment_id: shipmentId },
        values: {
          goods: [{ name: 'Стол складной', quantity: 2 }],
          cargoOriginalRows: { goods: orders[1].goods },
        },
      }),
    );
  });

  it('при конфликте сохраняет локальный ввод до подтверждения загрузки актуального заказа', async () => {
    readableShipmentField = 'shipment_id';
    checkRole.mockImplementation(async () => roleResponse(true));
    const meta = { allowedActions: { update: [22] } };
    const latest = { ...orders[1], goods: [{ name: 'Стол раздвижной', quantity: 2 }] };
    get
      .mockResolvedValueOnce({ data: { data: orders[1], meta } })
      .mockResolvedValueOnce({ data: { data: latest, meta } });
    update.mockRejectedValueOnce({ response: { status: 409 } });
    render(<ProcessWithOrders />);
    fireEvent.click(await screen.findByRole('button', { name: 'КГ-22' }));
    const goods = await screen.findByRole('textbox', { name: 'Товар' });
    fireEvent.change(goods, { target: { value: 'Стол обеденный' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить изменения' }));
    fireEvent.click(await screen.findByRole('button', { name: /Загрузить актуальный заказ/ }));
    const confirm = await screen.findByRole('button', { name: 'Загрузить' });
    expect(goods).toHaveValue('Стол обеденный');
    expect(get).toHaveBeenCalledOnce();
    fireEvent.click(confirm);
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Товар' })).toHaveValue('Стол раздвижной'));
    expect(get).toHaveBeenCalledTimes(2);
    expect(update).toHaveBeenCalledOnce();
    expect(screen.queryByRole('button', { name: /Загрузить актуальный заказ/ })).toBeNull();
  });

  it('позволяет вернуться к ДТ и ТС из недоступного заказа в том же окне', async () => {
    readableShipmentField = 'shipment_id';
    get.mockResolvedValueOnce({ data: { data: null } });
    render(<ProcessWithOrders />);
    fireEvent.click(await screen.findByText(/КГ-22/));
    expect(await screen.findByText(/Не удалось открыть заказ/)).toBeVisible();
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Вернуться к ДТ и ТС/ }));
    expect(screen.getByText(/КГ-21/)).toBeVisible();
  });

  it('меняет поступление в заказе, пересчитывает остаток и отправляет обе строки только при сохранении заказа', async () => {
    readableShipmentField = 'shipment_id';
    checkRole.mockImplementation(async () => roleResponse(true, ['billed_rub', 'payments']));
    const payments = [
      { date: '2026-11-12', number: '0041', amount: '100.70', company_id: '3' },
      { date: '2026-11-15', number: '0042', amount: '400.15', company_id: '3' },
    ];
    const order = { ...orders[1], payments, billed_rub: '2000.00' };
    get.mockResolvedValueOnce({ data: { data: order, meta: { allowedActions: { update: [22] } } } });
    update.mockResolvedValueOnce({ data: { data: [{ id: 22 }] } });
    render(<ProcessWithOrders />);
    fireEvent.click(await screen.findByRole('button', { name: 'КГ-22' }));
    const row = await screen.findByRole('row', { name: /15\.11\.2026.*0042.*ООО Вектор/ });
    fireEvent.click(within(row).getByRole('button', { name: 'Изменить поступление №0042' }));
    fireEvent.change(screen.getByLabelText('Сумма, ₽'), { target: { value: '1 250,00 ₽' } });
    fireEvent.change(screen.getByLabelText('Описание платежа'), { target: { value: 'Доплата' } });
    fireEvent.click(screen.getByRole('button', { name: 'Готово' }));
    expect(await screen.findByText('Доплата')).toBeVisible();
    expect(screen.getByText('1 250,00 ₽')).toBeVisible();
    expect(screen.getByText('649,30 ₽')).toBeVisible();
    expect(update).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить изменения' }));
    await waitFor(() => expect(update).toHaveBeenCalledOnce());
    expect(update).toHaveBeenCalledWith({
      filterByTk: 22,
      filter: { shipment_id: shipmentId },
      values: {
        payments: [payments[0], { ...payments[1], amount: '1250.00', description: 'Доплата' }],
        cargoOriginalRows: { payments },
      },
    });
  });

  it('создаёт заказ прямо в пустой карточке ДТ и передаёт её идентификатор вместе с товарами', async () => {
    allowOrderCreation();
    list.mockResolvedValueOnce({ data: { data: [], meta: { count: 0 } } });
    createOrder.mockResolvedValueOnce({ data: { data: { id: 22 } } });
    render(<ProcessWithOrders />);
    await addOrder();
    const goods = await screen.findByLabelText('Товар');
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.change(goods, { target: { value: 'Стол' } });
    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Клиент' }));
    fireEvent.click(await screen.findByText('ИП Петров'));
    fireEvent.click(screen.getByRole('button', { name: 'Создать заказ' }));
    await waitFor(() => expect(createOrder).toHaveBeenCalledOnce());
    expect(createOrder).toHaveBeenCalledWith({
      values: { client_id: '32', goods: [{ name: 'Стол', quantity: 1 }], shipment_id: shipmentId },
    });
    expect(await screen.findByRole('button', { name: /Вернуться к ДТ и ТС/ })).toBeVisible();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('сохраняет черновик создания после повторного открытия списка заказов этой же карточки ДТ', async () => {
    allowOrderCreation();
    const { rerender } = render(<ProcessWithOrders />);
    await screen.findByRole('button', { name: 'КГ-21' });
    await addOrder();
    const goods = await screen.findByRole('textbox', { name: 'Товар' });
    fireEvent.change(goods, { target: { value: 'Стул складной' } });
    rerender(<ProcessWithOrders showOrders={false} />);
    expect(screen.queryByRole('button', { name: 'КГ-21' })).toBeNull();
    rerender(<ProcessWithOrders />);
    expect(await screen.findByRole('textbox', { name: 'Товар' })).toHaveValue('Стул складной');
    expect(createOrder).not.toHaveBeenCalled();
  });

  it('создаёт ещё один заказ из редактора и при отмене возвращает незаписанные правки прежнего заказа', async () => {
    allowOrderCreation();
    get.mockResolvedValue({ data: { data: orders[1], meta: { allowedActions: { update: [22] } } } });
    render(<ProcessWithOrders />);
    fireEvent.click(await screen.findByRole('button', { name: 'КГ-22' }));
    const goods = await screen.findByRole('textbox', { name: 'Товар' });
    fireEvent.change(goods, { target: { value: 'Стол письменный' } });
    await addOrder();
    expect(await screen.findByRole('button', { name: 'КГ-22' })).toBeVisible();
    const newGoods = await screen.findByRole('textbox');
    expect(newGoods.id).not.toBe(goods.id);
    expect(newGoods).toHaveAccessibleName('Товар');
    expect(newGoods).toHaveValue('');
    expect(screen.getByRole('button', { name: /Создать заказ/ })).toBeEnabled();
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Отмена' }));
    expect(await screen.findByRole('textbox', { name: 'Товар' })).toHaveValue('Стол письменный');
    expect(screen.getByRole('button', { name: /Вернуться к ДТ и ТС/ })).toBeVisible();
    expect(createOrder).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it.each(['shipment_id', 'shipment'])(
    'показывает два связанных заказа при доступе к %s и открывает выбранный',
    async (field) => {
      readableShipmentField = field;
      render(<CargoShipmentOrders shipmentId={shipmentId} />);
      await expandOrders();
      const selected = await screen.findByRole('button', { name: 'КГ-22' });
      expect(screen.getByRole('button', { name: 'КГ-21' })).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Создать заказ' })).toBeNull();
      expect(list).toHaveBeenCalledWith(expect.objectContaining({ filter: { shipment_id: shipmentId } }));
      fireEvent.click(selected);
      const dialog = within(await screen.findByRole('dialog', { name: 'Заказ КГ-22' }));
      expect(await dialog.findByDisplayValue('Стол')).toBeTruthy();
      expect(get).toHaveBeenCalledWith(expect.objectContaining({ filterByTk: 22 }));
    },
  );

  it('обновляет заказы и папки поставки только после успешной отвязки', async () => {
    readableShipmentField = 'shipment_id';
    checkRole.mockImplementation(async () => roleResponse(true));
    get.mockResolvedValue({ data: { data: orders[1], meta: { allowedActions: { update: [22] } } } });
    update.mockResolvedValueOnce({ data: { data: [] } }).mockResolvedValueOnce({ data: { data: [{ id: 22 }] } });
    const onOrderSaved = vi.fn();
    render(<CargoShipmentOrders shipmentId={shipmentId} onOrderSaved={onOrderSaved} />);
    await expandOrders();
    fireEvent.click(await screen.findByRole('button', { name: 'КГ-22' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Отвязать' }));
    const save = screen.getByRole('button', { name: 'Сохранить заказ' });
    fireEvent.click(save);
    expect(await screen.findByText(/Заказ удалён или недоступен/)).toBeTruthy();
    expect(onOrderSaved).not.toHaveBeenCalled();
    expect(list).toHaveBeenCalledOnce();
    list.mockResolvedValueOnce({ data: { data: [orders[0]], meta: { count: 1 } } });
    fireEvent.click(save);
    await waitFor(() => expect(onOrderSaved).toHaveBeenCalledOnce());
    expect(update).toHaveBeenCalledWith({ filterByTk: 22, values: { shipment_id: null } });
    expect((await screen.findByRole('button', { name: /Заказы карго · 1$/ })).getAttribute('aria-expanded')).toBe(
      'true',
    );
    await waitFor(() => expect(screen.queryByRole('button', { name: 'КГ-22' })).toBeNull());
  });

  it('скрывает секцию у пустой поставки и после отвязки последнего заказа', async () => {
    readableShipmentField = 'shipment_id';
    checkRole.mockImplementation(async () => roleResponse(true));
    const empty = { data: { data: [], meta: { count: 0 } } };
    list
      .mockResolvedValueOnce(empty)
      .mockResolvedValueOnce({ data: { data: [orders[1]], meta: { count: 1 } } })
      .mockResolvedValueOnce(empty);
    get.mockResolvedValueOnce({ data: { data: orders[1], meta: { allowedActions: { update: [22] } } } });
    update.mockResolvedValueOnce({ data: { data: [{ id: 22 }] } });
    const { container, rerender } = render(<CargoShipmentOrders shipmentId="509" />);
    await waitFor(() => expect(list).toHaveBeenCalledOnce());
    expect(container.firstChild).toBeNull();
    rerender(<CargoShipmentOrders shipmentId={shipmentId} />);
    await expandOrders(1);
    fireEvent.click(await screen.findByRole('button', { name: 'КГ-22' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Отвязать' }));
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить заказ' }));
    await waitFor(() => expect(list).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(container.firstChild).toBeNull());
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('позволяет вернуться после удаления заказа другим пользователем', async () => {
    readableShipmentField = 'shipment_id';
    get.mockResolvedValueOnce({ data: { data: null } });
    const onOrderSaved = vi.fn();
    render(<CargoShipmentOrders shipmentId={shipmentId} onOrderSaved={onOrderSaved} />);
    await expandOrders();
    fireEvent.click(await screen.findByRole('button', { name: 'КГ-22' }));
    expect(await screen.findByText('Не удалось открыть заказ')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Назад' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(onOrderSaved).not.toHaveBeenCalled();
  });

  it.each([
    { next: 22, failed: false },
    { next: 21, failed: false },
    { next: 22, failed: true },
  ])('не теряет новый ввод при позднем ответе после Esc ($next, ошибка $failed)', async ({ next, failed }) => {
    readableShipmentField = null;
    checkRole.mockImplementation(async () => roleResponse(true));
    get.mockImplementation(async ({ filterByTk }) => ({
      data: { data: orders.find(({ id }) => id === filterByTk), meta: { allowedActions: { update: [filterByTk] } } },
    }));
    let finish!: () => void;
    update.mockReturnValueOnce(
      new Promise((resolve, reject) => {
        finish = () => (failed ? reject(new Error('Ошибка сети')) : resolve({ data: { data: [{ id: 21 }] } }));
      }),
    );
    render(<CargoOrders />);
    expect(await screen.findByRole('columnheader', { name: 'Номер заказа' })).toBeVisible();
    fireEvent.click(await screen.findByRole('button', { name: 'КГ-21' }));
    fireEvent.change(await screen.findByLabelText('Товар'), { target: { value: 'Первый ввод' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить заказ' }));
    await waitFor(() => expect(update).toHaveBeenCalledOnce());
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape', keyCode: 27 });
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'КГ-' + next }));
    fireEvent.change(await screen.findByLabelText('Товар'), { target: { value: 'Новый ввод' } });
    await act(async () => finish());
    expect(screen.getByLabelText('Товар')).toHaveValue('Новый ввод');
    expect(screen.queryByText(/Не удалось сохранить заказ/)).toBeNull();
    expect(list).toHaveBeenCalledTimes(failed ? 1 : 2);
  });

  it('скрывает блок и не запрашивает заказы при закрытой связи с поставкой', async () => {
    readableShipmentField = null;
    const { container } = render(<CargoShipmentOrders shipmentId={shipmentId} />);
    await waitFor(() => {
      expect(checkRole).toHaveBeenCalledWith(expect.objectContaining({ url: 'roles:check' }));
      expect(container.firstChild).toBeNull();
    });
    expect(resource).not.toHaveBeenCalledWith('cargo_orders');
    expect(list).not.toHaveBeenCalled();
  });

  it('ожидает ответа сервера, различает ошибку и отказ и позволяет повторить запрос', async () => {
    let failRequest!: (error: Error) => void;
    checkRole.mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          failRequest = reject;
        }),
    );
    render(<CargoOrders />);
    await waitFor(() => expect(checkRole).toHaveBeenCalled());
    expect(screen.queryByText('Нет доступа к заказам карго')).toBeNull();
    expect(list).not.toHaveBeenCalled();
    failRequest(new Error('Ошибка сети'));
    const retry = await screen.findByRole('button', { name: 'Повторить' });
    expect(screen.queryByText('Нет доступа к заказам карго')).toBeNull();
    checkRole.mockResolvedValueOnce({ data: { data: { resources: [], actions: {} } } });
    fireEvent.click(retry);
    expect(await screen.findByText('Нет доступа к заказам карго')).toBeTruthy();
    expect(list).not.toHaveBeenCalled();
  });

  it('использует права просмотра и создания из стратегии роли выбранного источника данных', async () => {
    api.auth.role = 'admin';
    checkRole.mockResolvedValueOnce({
      data: {
        data: { actionAlias: { list: 'view' } },
        meta: { dataSources: { main: { strategy: { actions: ['view', 'create'] } } } },
      },
    });
    render(<CargoOrders />);
    expect(await screen.findByRole('button', { name: 'Создать заказ' })).toBeTruthy();
    expect(await screen.findByRole('button', { name: 'КГ-21' })).toBeTruthy();
  });

  it('применяет ответ текущей роли и игнорирует запоздалые полные права предыдущей', async () => {
    let finish!: (payload: unknown) => void;
    checkRole.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const { rerender } = render(<CargoOrders />);
    await waitFor(() => expect(checkRole).toHaveBeenCalledTimes(1));
    api.auth.role = 'new-role';
    checkRole.mockResolvedValueOnce({ data: { data: {} } });
    rerender(<CargoOrders />);
    expect(await screen.findByText('Нет доступа к заказам карго')).toBeTruthy();
    await act(async () => {
      finish({ data: { data: { allowAll: true } } });
    });
    expect(screen.queryByRole('button', { name: 'Создать заказ' })).toBeNull();
    expect(list).not.toHaveBeenCalled();
  });
});
