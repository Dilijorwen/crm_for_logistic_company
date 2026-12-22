/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { describe, expect, it } from 'vitest';
import { calculateChinaCost, paymentBalance, totalPayments } from '../amounts';

describe('Расчёты заказа карго', () => {
  it('показывает остаток и переплату до копейки только при известной рублёвой сумме', () => {
    expect(paymentBalance('2377.07', '1000.07')).toEqual({ amount: '1377.00', overpaid: false });
    expect(paymentBalance('0.29', '0.30')).toEqual({ amount: '0.01', overpaid: true });
    expect(paymentBalance('0.30', '0.30')).toEqual({ amount: '0.00', overpaid: false });
    expect(paymentBalance(null, '1000.00')).toBeNull();
    expect(paymentBalance('1.', '0')).toBeNull();
  });
  it('суммирует в рублях и округляет до копеек только после умножения', () => {
    expect(totalPayments([{ amount: '0.1' }, { amount: '0.2' }])).toBe('0.30');
    expect(calculateChinaCost('1', '1.005')).toBe('1.01');
    expect(calculateChinaCost('999999999999.99', '12.12345678')).toBe('12123456779999.88');
    expect(calculateChinaCost('1', '')).toBeNull();
    expect(calculateChinaCost('1', '0')).toBeNull();
    expect(calculateChinaCost('0', '12')).toBe('0.00');
  });
});
