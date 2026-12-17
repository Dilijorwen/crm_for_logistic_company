/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React, { useState } from 'react';
import { Input, type InputProps } from 'antd';

export function decimalText(input: string, precision: number) {
  const amount = input
    .normalize('NFKC')
    .trim()
    .replace(/^(?:[₽$¥€]|RUB|USD|CNY)\s*/i, '')
    .replace(/\s*(?:[₽$¥€#]|руб\.?|RUB|USD|CNY)$/i, '');
  if (!amount) return input.trim() ? null : '';
  if (/\s/.test(amount) && !/^\d{1,3}(?: \d{3})+(?:[.,]\d*)?$/.test(amount)) return null;
  const clean = amount.replace(/ /g, '');
  // Второй разделитель меняет границу дроби только при корректной группировке разрядов.
  const grouped = clean.match(/^(\d{1,3}(?:,\d{3})+)\.(\d+)$/) ?? clean.match(/^(\d{1,3}(?:\.\d{3})+),(\d+)$/);
  if (grouped) return grouped[1].replace(/[.,]/g, '') + ',' + grouped[2].slice(0, precision);
  if (/^\d{1,3}([.,])\d{3}(?:\1\d{3})+$/.test(clean)) return clean.replace(/[.,]/g, '');
  const decimal = clean.match(/^(\d*)[.,](?:(\d+)[.,]?)?$/);
  if (decimal) return (decimal[1] || '0') + ',' + (decimal[2] ?? '').slice(0, precision);
  return /^\d+$/.test(clean) ? clean : null;
}

function decimalString(value: string | number, precision: number) {
  if (typeof value === 'number') {
    return value.toLocaleString('en-US', { useGrouping: false, maximumFractionDigits: precision });
  }
  const [whole, fraction = ''] = value.split('.');
  if (fraction.length <= precision || !/^\d+\.\d+$/.test(value)) return value;
  // Старые курсы хранятся с большей точностью. Округление касается только отображения.
  const units = BigInt(whole + fraction.slice(0, precision));
  const digits = String(units + (fraction[precision] >= '5' ? 1n : 0n)).padStart(precision + 1, '0');
  return digits.slice(0, -precision) + '.' + digits.slice(-precision);
}

export function formatDecimal(value: string | number | null | undefined, precision = 2) {
  if (value == null || value === '') return '';
  const [whole, fraction = ''] = decimalString(value, precision).split('.');
  const digits = precision === 2 ? fraction.padEnd(2, '0') : fraction.replace(/0+$/, '');
  return whole.replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0') + (digits ? ',' + digits : '');
}

type DecimalProps = Pick<
  InputProps,
  | 'id'
  | 'disabled'
  | 'readOnly'
  | 'placeholder'
  | 'style'
  | 'onBlur'
  | 'onFocus'
  | 'onPressEnter'
  | 'autoFocus'
  | 'className'
  | 'status'
  | 'aria-label'
  | 'aria-required'
  | 'aria-invalid'
  | 'aria-describedby'
> & {
  value?: string | number | null;
  precision?: number;
  stringMode?: boolean;
  preserveInvalidInput?: boolean;
  onChange?: (value: string | number | null) => void;
};

export function DecimalInput({
  value,
  onChange,
  onFocus,
  onBlur,
  precision = 2,
  stringMode = true,
  preserveInvalidInput = false,
  ...props
}: DecimalProps) {
  const [draft, setDraft] = useState<{ text: string; value: DecimalProps['value'] }>();
  const [rejected, setRejected] = useState(false);
  const editing = draft && String(draft.value) === String(value);
  const invalid = preserveInvalidInput && typeof value === 'string' && !/^\d+(?:\.\d+)?$/.test(value);
  return (
    <>
      <Input
        {...props}
        inputMode="decimal"
        status={rejected ? 'error' : props.status}
        aria-invalid={rejected || props['aria-invalid']}
        value={editing ? draft.text : invalid ? value : formatDecimal(value, precision)}
        onFocus={(event) => {
          if (!invalid) setDraft({ text: decimalString(value ?? '', precision).replace('.', ','), value });
          onFocus?.(event);
        }}
        onChange={(event) => {
          const raw = event.target.value;
          const text = decimalText(raw, precision);
          setRejected(text === null && !preserveInvalidInput);
          if (text === null) {
            setDraft(undefined);
            if (preserveInvalidInput) onChange?.(raw);
            return;
          }
          const canonical = text.replace(/,$/, '').replace(',', '.');
          const next = !canonical ? null : stringMode ? canonical : Number(canonical);
          setDraft({ text, value: next });
          onChange?.(next);
        }}
        onBlur={(event) => {
          setDraft(undefined);
          onBlur?.(event);
        }}
      />
      {rejected && <span role="alert">Значение не принято. Введите неотрицательное число.</span>}
    </>
  );
}
