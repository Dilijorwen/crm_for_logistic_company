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
  const clean = input.normalize('NFKC').replace(/[^0-9.,]/g, '');
  // Второй разделитель меняет границу дроби только при корректной группировке разрядов.
  const grouped = clean.match(/^(\d{1,3}(?:,\d{3})+)\.(\d+)/) ?? clean.match(/^(\d{1,3}(?:\.\d{3})+),(\d+)/);
  if (grouped) return grouped[1].replace(/[.,]/g, '') + ',' + grouped[2].slice(0, precision);
  if (/^\d{1,3}([.,])\d{3}(?:\1\d{3})+$/.test(clean)) return clean.replace(/[.,]/g, '');
  const split = clean.search(/[.,]/);
  if (split < 0) return clean;
  const whole = clean.slice(0, split).replace(/[.,]/g, '') || '0';
  return (
    whole +
    ',' +
    clean
      .slice(split + 1)
      .replace(/[.,]/g, '')
      .slice(0, precision)
  );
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
  onChange?: (value: string | number | null) => void;
};

export function DecimalInput({
  value,
  onChange,
  onFocus,
  onBlur,
  precision = 2,
  stringMode = true,
  ...props
}: DecimalProps) {
  const [draft, setDraft] = useState<{ text: string; value: DecimalProps['value'] }>();
  const editing = draft && String(draft.value) === String(value);
  return (
    <Input
      {...props}
      inputMode="decimal"
      value={editing ? draft.text : formatDecimal(value, precision)}
      onFocus={(event) => {
        setDraft({ text: decimalString(value ?? '', precision).replace('.', ','), value });
        onFocus?.(event);
      }}
      onChange={(event) => {
        const text = decimalText(event.target.value, precision);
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
  );
}
