/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import Decimal from 'decimal.js';
import type { CargoPayment } from '../../../contracts/cargo';

const Money = Decimal.clone({ precision: 40 });
type Amount = string | number | null | undefined;

export function calculateChinaCost(amount: Amount, rate: Amount): string | null {
  if (amount == null || amount === '' || rate == null || rate === '') return null;
  try {
    const value = new Money(amount);
    const purchaseRate = new Money(rate);
    if (!value.isFinite() || value.isNegative() || !purchaseRate.isFinite() || purchaseRate.lte(0)) return null;
    return value.times(purchaseRate).toFixed(2);
  } catch {
    // Incomplete decimal input is possible while editing the amount.
    return null;
  }
}

export function totalPayments(payments: ReadonlyArray<Pick<CargoPayment, 'amount'>>): string {
  return payments.reduce((sum, payment) => sum.plus(payment.amount), new Money(0)).toFixed(2);
}

export function paymentBalance(billed: Amount, received: string) {
  if (billed == null || !/^\d+(?:\.\d+)?$/.test(String(billed))) return null;
  const difference = new Money(billed).minus(received);
  return { overpaid: difference.lt(0), amount: difference.abs().toFixed(2) };
}
