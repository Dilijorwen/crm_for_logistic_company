/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { describe, expect, it } from 'vitest';
import { cargoGoods, cargoPayments, validateCargoFinances } from '../CargoOrder';

const good = { name: ' Светильник ', quantity: 3 };
const payment = { date: '2024-02-29', amount: '127.53', company_id: '927766003880001100', number: '0003' };

describe('заказ карго', () => {
  it('сохраняет отдельные позиции и проверяет количество', () => {
    expect(cargoGoods([good, good])).toEqual([
      { name: 'Светильник', quantity: 3 },
      { name: 'Светильник', quantity: 3 },
    ]);
    for (const invalid of [[], [{}], [{ ...good, quantity: 0.1 }], [{ ...good, name: '  ' }]]) {
      expect(() => cargoGoods(invalid)).toThrow();
    }
  });

  it('сохраняет номера ПП и компаний без потери точности', () => {
    expect(cargoPayments([payment])).toEqual([{ ...payment, description: '' }]);
    for (const data of [
      { date: '2025-02-29' },
      { company_id: Number(payment.company_id) },
      { amount: '-1' },
      { amount: '0.001' },
      { number: '' },
    ]) {
      expect(() => cargoPayments([{ ...payment, ...data }])).toThrow();
    }
  });

  it('проверяет валюту, статус, дату и положительный курс', () => {
    expect(() => validateCargoFinances({ status: 'calculation' })).not.toThrow();
    for (const data of [
      { china_payment: 0 },
      { china_currency: 'EUR' },
      { status: 'unknown' },
      { china_currency: 'USD', china_purchase_rate: 0 },
      { upd_date: '2026-02-31' },
    ]) {
      expect(() => validateCargoFinances({ status: 'issued', ...data })).toThrow();
    }
  });
});
