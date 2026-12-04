/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { describe, expect, it } from 'vitest';
import { calculateChinaCost, totalPayments } from '../amounts';

describe('Расчёты заказа карго', () => {
  it('суммирует в рублях и округляет до копеек только после умножения', () => {
    expect(totalPayments([{ amount: '0.1' }, { amount: '0.2' }])).toBe('0.30');
    expect(calculateChinaCost('1', '1.005')).toBe('1.01');
    expect(calculateChinaCost('999999999999.99', '12.12345678')).toBe('12123456779999.88');
    expect(calculateChinaCost('1', '')).toBeNull();
    expect(calculateChinaCost('1', '0')).toBeNull();
    expect(calculateChinaCost('0', '12')).toBe('0.00');
  });
});
