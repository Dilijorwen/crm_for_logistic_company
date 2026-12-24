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
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ShipmentField } from '../ui/ShipmentField';

const card = {
  id: '502',
  processNumber: 23,
  status: 'queue',
  importerName: 'Импортёр ДВ',
  processCardNumber: 2,
  invoiceNumber: 'INV-123',
  declarationNumber: '10702070/011226/1234567',
  applicationNumber: '333',
  invoiceValue: '1045.67',
  customsPayments: '321.87',
  vehicles: [
    { id: '46', registration_number: 'А123ВС' },
    { id: '51', registration_number: 'Е944КС' },
  ],
  chineseClientName: 'Клиент',
  orders: 1,
};
const api = { auth: { role: 'test' } };
const load = vi.fn();
vi.mock('../../../entities/cargo', () => ({
  loadCargoTransport: (...args: unknown[]) => load(...args),
  listCargoCards: async () => ({ data: [card], meta: { count: 1 } }),
}));
vi.mock('@nocobase/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@nocobase/client')>()),
  useAPIClient: () => api,
  useRequest: (await import('ahooks')).useRequest,
}));
vi.mock('@log-company/plugin-process-governance/client', async () => ({
  ...(await import('../../../../../../plugin-process-governance/src/client/shared/ui')),
  ...(await import(
    '../../../../../../plugin-process-governance/src/client/widgets/workspace-table/ui/ClientProcessTable'
  )),
}));

describe('привязка карточки ДТ', () => {
  beforeEach(() => {
    load.mockReset().mockResolvedValue(new Map([[card.id, card]]));
  });

  it('оставляет краткую строку и раскрывает сведения ДТ без повторов и дополнительного запроса', async () => {
    const { container } = render(<ShipmentField value={card.id} disabled />);
    expect(await screen.findByText('Карточка №2 · Клиент')).toBeVisible();
    expect(container.textContent).toMatch(/Процесс №23.*ТС.*А123ВС · Е944КС.*Карточка №2/);
    expect(screen.queryByText(/№46|№51|№502|ЗВ · 333|Изменить привязку|Отвязать/)).toBeNull();
    const details = screen.getByRole('button', { name: /Данные из карточки ДТ/ });
    expect(details).toHaveAttribute('aria-expanded', 'false');
    expect(container).not.toHaveTextContent(/Инвойс|INV-123|10702070|Курс выпуска|321,87|Импортёр ДВ/);
    fireEvent.click(details);
    expect(details).toHaveAttribute('aria-expanded', 'true');
    for (const value of [
      card.declarationNumber,
      card.invoiceNumber,
      'Дата выпуска ДТ',
      'Таможенные платежи',
      '321,87 ₽',
      '1 045,67',
      'Курс выпуска ($)',
      'Курс выпуска (¥)',
      'В очереди',
      card.importerName,
    ]) {
      expect(screen.getByText(value)).toBeVisible();
    }
    expect(screen.getAllByText(/А123ВС/)).toHaveLength(1);
    expect(screen.queryByText('Номер ЗВ')).toBeNull();
    fireEvent.click(details);
    expect(details).toHaveAttribute('aria-expanded', 'false');
    expect(load).toHaveBeenCalledOnce();
  });

  it('показывает ЗВ до появления номера ДТ и сбрасывает подробности при смене привязки', async () => {
    const other = { ...card, id: '503', declarationNumber: undefined, invoiceNumber: 'INV-456' };
    load.mockResolvedValue(
      new Map<string, typeof card | typeof other>([
        [card.id, card],
        [other.id, other],
      ]),
    );
    const { rerender } = render(<ShipmentField value={other.id} />);
    const details = () => screen.findByRole('button', { name: /Данные из карточки ДТ/ });
    fireEvent.click(await details());
    expect(screen.getByText('Номер ЗВ')).toBeVisible();
    expect(screen.getByText('333')).toBeVisible();
    expect(screen.getByText(other.invoiceNumber)).toBeVisible();
    rerender(<ShipmentField value={card.id} />);
    expect(await details()).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText(other.invoiceNumber)).toBeNull();
    rerender(<ShipmentField value={null} />);
    expect(screen.queryByText('Данные из карточки ДТ')).toBeNull();
  });

  it('не применяет выбор при отмене и возвращает идентификатор только после подтверждения', async () => {
    const change = vi.fn();
    render(<ShipmentField onChange={change} />);
    const bind = screen.getByRole('button', { name: 'Привязать к карточке ДТ' });
    fireEvent.click(bind);
    let modal = within(await screen.findByRole('dialog', { name: 'Выберите карточку ДТ' }));
    expect(modal.getByRole('button', { name: /Привязать$/ })).toBeDisabled();
    fireEvent.click(await modal.findByRole('radio'));
    fireEvent.click(modal.getByRole('button', { name: 'Отмена' }));
    expect(change).not.toHaveBeenCalled();
    fireEvent.click(bind);
    modal = within(await screen.findByRole('dialog'));
    fireEvent.click(await modal.findByRole('radio'));
    fireEvent.click(modal.getByRole('button', { name: /Привязать$/ }));
    expect(change).toHaveBeenCalledWith(card.id);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('повторяет загрузку, меняет карточку и сохраняет возможность отвязки при ограниченном доступе', async () => {
    load.mockRejectedValueOnce(new Error('offline'));
    const change = vi.fn();
    const { rerender } = render(<ShipmentField value={card.id} onChange={change} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Повторить' }));
    expect(await screen.findByText('Карточка №2 · Клиент')).toBeVisible();
    rerender(<ShipmentField value="900" onChange={change} />);
    expect(await screen.findByText('Карточка ДТ недоступна')).toBeVisible();
    expect(screen.queryByText('Данные из карточки ДТ')).toBeNull();
    expect(screen.queryByText('Карточка №2 · Клиент')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Отвязать' }));
    expect(change).toHaveBeenCalledWith(null);
  });
});
