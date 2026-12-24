/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { CargoCardPicker } from '../ui/CargoCardPicker';
import type { CargoCard, Page } from '../../../entities/cargo';

const list = vi.fn();
const api = {};
vi.mock('@nocobase/client', () => ({ useAPIClient: () => api }));
vi.mock('../../../entities/cargo', () => ({ listCargoCards: (...args: unknown[]) => list(...args) }));
vi.mock('@log-company/plugin-process-governance/client', async () => ({
  ...(await import('../../../../../../plugin-process-governance/src/client/shared/ui/ProcessCardSummary')),
  transportIcon: () => null,
}));

const records: Page<CargoCard> = {
  data: [
    {
      id: '400',
      processNumber: 42,
      processCardNumber: 3,
      vehicles: [
        { id: '15', registration_number: 'A199BC' },
        { id: '12', registration_number: 'B188CC' },
      ],
      chineseClientName: 'ИМПОРТ',
      invoiceNumber: 'INV-88',
      declarationNumber: 'ДТ-88',
      applicationNumber: 'ЗВ-44',
      orders: 3,
    },
  ],
  meta: { count: 1 },
};

it('выбирает одну ДТ со всеми её ТС и показывает номер внутри процесса вместо идентификатора', async () => {
  list.mockResolvedValue(records);
  const onSelect = vi.fn();
  render(<CargoCardPicker onSelect={onSelect} onClose={vi.fn()} />);
  const row = await screen.findByText('Карточка №3 · ИМПОРТ');
  expect(screen.getByText('A199BC')).toBeTruthy();
  expect(screen.getByText('B188CC')).toBeTruthy();
  expect(screen.getByText('3 заказа')).toBeTruthy();
  expect(screen.getByText(/ДТ-88/)).toBeTruthy();
  expect(screen.queryByText(/ЗВ-44/)).toBeNull();
  const confirm = screen.getByRole('button', { name: /Привязать/ });
  expect(confirm).toBeDisabled();
  fireEvent.click(row);
  expect(onSelect).not.toHaveBeenCalled();
  fireEvent.click(confirm);
  expect(onSelect).toHaveBeenCalledWith('400');
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'другая' } });
  expect(confirm).toBeDisabled();
  await waitFor(() => expect(list).toHaveBeenCalledWith(api, 1, 'другая', expect.any(Function)));
  expect(confirm).toBeDisabled();
});

it('не привязывает предыдущую строку после сбоя, поддерживает повтор и отмену', async () => {
  list.mockRejectedValueOnce(new Error()).mockResolvedValue(records);
  const onSelect = vi.fn(),
    onClose = vi.fn();
  render(<CargoCardPicker initial="400" onSelect={onSelect} onClose={onClose} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Повторить' }));
  await screen.findByText('INV-88');
  fireEvent.click(screen.getByRole('button', { name: 'Отмена' }));
  expect(onClose).toHaveBeenCalledOnce();
  expect(onSelect).not.toHaveBeenCalled();
});
