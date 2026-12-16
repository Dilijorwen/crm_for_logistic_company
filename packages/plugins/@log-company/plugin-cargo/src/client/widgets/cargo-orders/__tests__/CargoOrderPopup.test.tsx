/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React from 'react';
import { App } from 'antd';
import { FlowEngine } from '@nocobase/flow-engine';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { CargoOrderEditorBlockModel } from '../ui/CargoOrderEditorBlockModel';
import { CargoPaymentTotalFieldModel } from '../ui/CargoPaymentTotalFieldModel';
import type { Identifier } from '../../../entities/cargo';

vi.mock(
  '@log-company/plugin-process-governance/client',
  () => import('../../../../../../plugin-process-governance/src/client/shared/ui/DecimalInput'),
);
vi.mock('@nocobase/client', async () => {
  const { FlowModel } = await import('@nocobase/flow-engine');
  return { BlockModel: FlowModel, FieldModel: FlowModel };
});

vi.mock('../ui/OrderEditor', () => ({
  OrderEditor: ({ onSaved }: { onSaved: (id: Identifier) => void }) => (
    <button onClick={() => onSaved('32')}>Создать заказ</button>
  ),
}));
vi.mock('../ui/SavedOrder', () => ({
  SavedOrder: ({ id, onSaved }: { id: Identifier; onSaved: (id: Identifier) => void }) => (
    <button onClick={() => onSaved(id)}>Сохранить КГ-{id}</button>
  ),
}));

function openEditor(create: boolean, filterByTk?: Identifier) {
  const engine = new FlowEngine();
  const close = vi.fn();
  engine.registerModels({ CargoOrderEditorBlockModel });
  const block = engine.createModel<CargoOrderEditorBlockModel>({
    use: 'CargoOrderEditorBlockModel',
    props: { create },
  });
  block.context.defineProperty('view', { value: { inputArgs: { filterByTk }, close } });
  render(<App>{block.renderComponent()}</App>);
  return { engine, close };
}

describe('Карточка из штатной таблицы карго', () => {
  it('после создания открывает сохранённый заказ и обновляет таблицу при возврате', () => {
    const { engine, close } = openEditor(true);
    fireEvent.click(screen.getByRole('button', { name: 'Создать заказ' }));
    expect(close).not.toHaveBeenCalled();
    expect(engine.getDataSourceDirtyVersion('main', 'cargo_orders')).toBe(1);
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить КГ-32' }));
    expect(engine.getDataSourceDirtyVersion('main', 'cargo_orders')).toBe(2);
    expect(close).toHaveBeenCalledOnce();
  });

  it('открывает выбранный номер и не подменяет редактирование созданием при потере номера', () => {
    const { close } = openEditor(false);
    expect(screen.getByText('Не удалось определить номер заказа')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Назад' }));
    expect(close).toHaveBeenCalledOnce();
    openEditor(false, '123');
    expect(screen.getByRole('button', { name: 'Сохранить КГ-123' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Создать заказ' })).toBeNull();
  });

  it('суммирует платежи в колонке обычной таблицы', () => {
    const engine = new FlowEngine();
    engine.registerModels({ CargoPaymentTotalFieldModel });
    const field = engine.createModel<CargoPaymentTotalFieldModel>({
      use: 'CargoPaymentTotalFieldModel',
      props: { value: [{ amount: '100.19' }, { amount: '30.12' }] },
    });
    render(field.render());
    expect(screen.getByText('130,31 ₽')).toBeTruthy();
  });
});
