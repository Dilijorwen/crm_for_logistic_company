/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import {
  CARGO_PURCHASE_RATE_SCALE,
  CARGO_STATUS_LABELS,
  type CargoGoodsItem,
  type CargoPayment,
} from '../../contracts/cargo';

export class InvalidCargoOrder extends Error {}

export class CargoOrderConflict extends Error {}

export function assertCargoRowsCurrent(
  fields: ('goods' | 'payments')[],
  original: unknown,
  current: Record<string, unknown> | null,
): void {
  const expected = attributes(original);
  for (const field of fields) {
    const normalize = field === 'goods' ? cargoGoods : cargoPayments;
    if (!Object.prototype.hasOwnProperty.call(expected, field)) reject('Отсутствуют исходные строки заказа.');
    if (!current || JSON.stringify(normalize(expected[field])) !== JSON.stringify(normalize(current[field]))) {
      throw new CargoOrderConflict('Данные заказа изменились. Откройте заказ заново и проверьте товары и поступления.');
    }
  }
}

export function assertPaymentCompanyRemovable(inUse: boolean): void {
  if (inUse)
    throw new CargoOrderConflict(
      'Компания указана в поступлениях по заказам карго. Сначала измените получателя платежей.',
    );
}

function reject(message: string): never {
  throw new InvalidCargoOrder(message);
}

function attributes(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) reject('Проверьте строки заказа.');
  return value as Record<string, unknown>;
}

export function cargoIdentifier(value: unknown): string {
  if ((typeof value !== 'string' && !Number.isSafeInteger(value)) || !/^[1-9]\d{0,18}$/.test(String(value))) {
    reject('Выберите существующую запись.');
  }
  if (BigInt(String(value)) > 9223372036854775807n) reject('Выберите существующую запись.');
  return String(value);
}

function amount(value: unknown, title: string, scale = 2): string {
  const pattern = new RegExp('^\\d{1,12}(?:\\.\\d{1,' + scale + '})?$');
  if ((typeof value !== 'number' && typeof value !== 'string') || !pattern.test(String(value))) {
    reject('Укажите корректное значение поля «' + title + '».');
  }
  return String(value);
}

function dateOnly(value: unknown, title: string): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) reject('Проверьте поле «' + title + '».');
  const date = new Date(value + 'T00:00:00Z');
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    reject('Проверьте поле «' + title + '».');
  }
  return value;
}

function requiredText(value: unknown, title: string): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 255) {
    reject('Заполните поле «' + title + '» (до 255 символов).');
  }
  return value.trim();
}

export function cargoGoods(value: unknown): CargoGoodsItem[] {
  if (!Array.isArray(value) || !value.length) reject('Добавьте хотя бы один товар.');
  return value.map((row) => {
    const { name, quantity } = attributes(row);
    if (typeof quantity !== 'number' || !Number.isSafeInteger(quantity) || quantity <= 0) {
      reject('Укажите положительное целое количество товара.');
    }
    return { name: requiredText(name, 'Товар'), quantity };
  });
}

export function cargoPayments(value: unknown): CargoPayment[] {
  if (!Array.isArray(value)) reject('Проверьте поступления от клиента.');
  return value.map((row) => {
    const payment = attributes(row);
    const sum = amount(payment.amount, 'Сумма платежа');
    if (Number(sum) <= 0) reject('Сумма платежа должна быть больше нуля.');
    if (payment.description != null && typeof payment.description !== 'string') reject('Проверьте описание платежа.');
    return {
      date: dateOnly(payment.date, 'Дата платежа'),
      number: requiredText(payment.number, '№ ПП'),
      amount: sum,
      company_id: cargoIdentifier(payment.company_id),
      description: typeof payment.description === 'string' ? payment.description.trim() : '',
    };
  });
}

export function validateCargoFinances(values: Record<string, unknown>, previousRate?: unknown): void {
  if (!Object.prototype.hasOwnProperty.call(CARGO_STATUS_LABELS, String(values.status)))
    reject('Выберите статус заказа.');
  if (values.upd_date != null) dateOnly(values.upd_date, 'Дата УПД');
  if (values.upd_number != null && (typeof values.upd_number !== 'string' || values.upd_number.length > 255)) {
    reject('Проверьте номер УПД.');
  }
  for (const [field, title] of [
    ['billed_rub', 'Выставлено клиенту, ₽'],
    ['billed_usd', 'Выставлено клиенту, $'],
    ['china_payment', 'Оплата в КНР'],
    ['russia_costs', 'Расходы в России'],
  ]) {
    if (values[field] != null) amount(values[field], title);
  }
  if (values.china_currency == null && (values.china_payment != null || values.china_purchase_rate != null)) {
    reject('Выберите валюту оплаты в КНР.');
  }
  if (values.china_currency != null && !['USD', 'CNY'].includes(String(values.china_currency))) {
    reject('Для оплаты в КНР выберите доллары или юани.');
  }
  if (values.china_purchase_rate != null) {
    const rate = amount(values.china_purchase_rate, 'Курс покупки', 8);
    if (Number(rate) <= 0) reject('Курс покупки валюты должен быть больше нуля.');
    const fraction = rate.split('.')[1] ?? '';
    if (rate !== String(previousRate) && /[1-9]/.test(fraction.slice(CARGO_PURCHASE_RATE_SCALE))) {
      reject('Укажите курс покупки валюты с точностью до трёх знаков после запятой.');
    }
  }
}
