/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

export const CARGO_PURCHASE_RATE_SCALE = 3;
export const CARGO_ORDER_BINDING_LIMIT = 200;

export const CARGO_STATUS_LABELS = {
  calculation: 'На расчёте',
  approval: 'На согласовании',
  china_warehouse: 'На складе в Китае',
  transit: 'В пути',
  russia_warehouse: 'На складе в РФ',
  issued: 'Выдан',
} as const;

export type CargoStatus = keyof typeof CARGO_STATUS_LABELS;
export type CargoCurrency = 'USD' | 'CNY';
export type CargoGoodsItem = { name: string; quantity: number };
export type CargoPayment = {
  number: string;
  date: string;
  amount: string | number;
  company_id: string | number;
  description?: string;
};

export function isCargoIdentifier(value: unknown): value is string | number {
  return (
    (typeof value === 'string' || Number.isSafeInteger(value)) &&
    /^[1-9]\d{0,18}$/.test(String(value)) &&
    BigInt(String(value)) <= 9223372036854775807n
  );
}
