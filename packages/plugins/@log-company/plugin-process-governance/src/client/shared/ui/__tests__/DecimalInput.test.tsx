/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { DecimalInput } from '../DecimalInput';

it('не заменяет числовое значение некорректной суммой и разрешает исправление', () => {
  const onChange = vi.fn();
  render(<DecimalInput value={12} stringMode={false} onChange={onChange} />);
  const input = screen.getByRole('textbox');
  fireEvent.change(input, { target: { value: '-1 250,00' } });
  expect(input).toHaveValue('12,00');
  expect(input).toHaveAttribute('aria-invalid', 'true');
  expect(screen.getByRole('alert')).toHaveTextContent('Значение не принято');
  expect(onChange).not.toHaveBeenCalled();
  fireEvent.change(input, { target: { value: '1 250,25 ₽' } });
  expect(onChange).toHaveBeenCalledWith(1250.25);
  expect(screen.queryByRole('alert')).toBeNull();
});
