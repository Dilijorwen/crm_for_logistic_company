/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React, { useState } from 'react';
import { FlowEngine, FlowModel } from '@nocobase/flow-engine';
import { Form } from 'antd';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { SharedShipmentEdits } from '../../../../shared/lib';
import {
  SharedShipmentLinks,
  SharedShipmentNavigation,
  VehicleKeyContext,
  type CargoWorkspaceProps,
} from '../../../../shared/ui';
import { ProcessRelations } from '../ProcessRelations';

const vehicles = [
  { key: '10', label: 'А 123 СС', shipmentIds: ['40', '41'] },
  { key: '11', label: 'М 825 АМ', shipmentIds: ['41'] },
];
const data = {
  trip: {
    number: 12,
    shipmentCount: 2,
    runIds: ['10', '11'],
    cardNumbers: { '40': 1, '41': 2 },
    vehicles: vehicles.map(({ key: id, shipmentIds }) => ({ id, shipmentIds, sourceIds: id === '11' ? ['10'] : [] })),
  },
  rows: [{ id: '10:40' }, { id: '10:41' }, { id: '11:41' }],
};

function fixture(withOrders = false, count = 1) {
  const engine = new FlowEngine();
  const host = engine.createModel({ use: FlowModel });
  const edits = new SharedShipmentEdits();
  const open = vi.fn();
  const orders = Array.from({ length: count }, (_, index) => ({
    id: String(91 + index),
    label: 'КГ-' + (91 + index) + ' — Заказчик',
  }));
  function Cargo({ render, shipmentIds, inline, cards }: CargoWorkspaceProps) {
    const [activeOrderId, setOrder] = useState<string>();
    return (
      <>
        {render({
          byShipment: new Map(shipmentIds.includes('41') ? [['41', orders]] : []),
          loading: false,
          open: (id) => {
            open(id);
            if (inline) setOrder(id);
          },
          activeOrderId,
          close: () => setOrder(undefined),
          editor: activeOrderId && (
            <output>
              Заказ {activeOrderId} · {cards?.get('41')?.vehicle}
            </output>
          ),
        })}
      </>
    );
  }
  if (withOrders) host.context.defineProperty('app', { value: { getComponent: () => Cargo } });
  function Vehicle({ item }: { item: (typeof vehicles)[number] }) {
    const [form] = Form.useForm();
    const [active, select] = useState(item.shipmentIds[0]);
    const [draft, setDraft] = useState(false);
    const rows = item.shipmentIds.map((id) => ({ id }));
    const items = rows.map(({ id }) => ({ key: id, label: id === '40' ? 'Первая' : 'Общая' }));
    if (draft) items.push({ key: 'draft-1', label: 'Новая' });
    return (
      <VehicleKeyContext.Provider value={item.key}>
        <Form form={form}>
          <SharedShipmentLinks
            shipmentId={active === 'draft-1' ? undefined : active}
            rows={rows}
            currentKey={active}
            items={items}
            select={select}
            form={form}
            emitter={host.emitter}
          />
          <input aria-label={item.label} />
          <output>{item.key + '/' + active}</output>
          <button type="button" onClick={() => setDraft(true)}>
            Черновик {item.key}
          </button>
        </Form>
      </VehicleKeyContext.Provider>
    );
  }
  function Editor() {
    const [active, select] = useState('10');
    return (
      <SharedShipmentNavigation graph vehicles={vehicles} edits={edits} selectVehicle={select}>
        <ProcessRelations host={host} active={active} saving={false} data={data}>
          <output>ТС {active}</output>
          {vehicles.map((item) => (
            <Vehicle key={item.key} item={item} />
          ))}
        </ProcessRelations>
      </SharedShipmentNavigation>
    );
  }
  render(<Editor />);
  return { graph: within(screen.getByRole('region', { name: 'Связи процесса' })), open };
}

it('связывает общую карточку с обоими ТС и переключает поля на месте с учётом направления реэкспорта', () => {
  const { graph } = fixture();
  expect(graph.queryByText('Заказы карго')).toBeNull();
  const input = screen.getByRole('textbox', { name: 'А 123 СС' });
  fireEvent.change(input, { target: { value: 'Не сохранено' } });
  const shared = graph.getByRole('button', { name: 'Общая' });
  expect(shared).toHaveAttribute('title', 'Общая · ТС А 123 СС, М 825 АМ');
  fireEvent.click(shared);
  expect(screen.getByText('10/41')).toBeVisible();
  fireEvent.click(graph.getByRole('button', { name: 'М 825 АМ' }));
  fireEvent.click(shared);
  expect(screen.getByText('ТС 11')).toBeVisible();
  fireEvent.click(graph.getByRole('button', { name: 'Реэкспорт из А 123 СС в М 825 АМ' }));
  expect(screen.getByText('ТС 10')).toBeVisible();
  expect(screen.getByRole('textbox', { name: 'А 123 СС' })).toBe(input);
  expect(input).toHaveValue('Не сохранено');
});

it('не объединяет местные черновики с одинаковыми ключами и открывает заказ у нужной ДТ', () => {
  const { graph, open } = fixture(true);
  fireEvent.click(screen.getByText('Черновик 10'));
  fireEvent.click(screen.getByText('Черновик 11'));
  expect(graph.getAllByRole('button', { name: 'Новая' })).toHaveLength(2);
  fireEvent.click(graph.getByTitle('Новая · ТС М 825 АМ'));
  expect(screen.getByText('11/draft-1')).toBeVisible();
  expect(screen.getByText('10/40')).toBeVisible();
  fireEvent.click(graph.getByRole('button', { name: 'КГ-91 — Заказчик · Общая' }));
  expect(open).toHaveBeenCalledWith('91');
  expect(screen.getByText('Заказ 91 · М 825 АМ')).toBeVisible();
  expect(screen.getByText('11/41')).not.toBeVisible();
  fireEvent.click(graph.getByRole('button', { name: 'Общая' }));
  expect(screen.getByText('11/41')).toBeVisible();
});

it('показывает четыре заказа, сохраняет выбранную страницу и возвращает заполненную форму без перемонтирования', () => {
  const { graph } = fixture(true, 6);
  const input = screen.getByRole('textbox', { name: 'А 123 СС' });
  fireEvent.change(input, { target: { value: 'Правка ТС' } });
  expect(graph.queryByRole('button', { name: /Создать|Добавить/ })).toBeNull();
  expect(graph.getAllByRole('button', { name: /КГ-/ })).toHaveLength(4);
  fireEvent.click(graph.getByRole('button', { name: 'Следующие заказы' }));
  expect(graph.getAllByRole('button', { name: /КГ-/ })).toHaveLength(2);
  fireEvent.click(graph.getByRole('button', { name: /КГ-96/ }));
  expect(graph.getByRole('button', { name: /КГ-96/ })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByText('Заказ 96 · А 123 СС')).toBeVisible();
  expect(input).not.toBeVisible();
  fireEvent.click(graph.getByRole('button', { name: 'Первая' }));
  expect(input).toBeVisible();
  expect(input).toHaveValue('Правка ТС');
});
