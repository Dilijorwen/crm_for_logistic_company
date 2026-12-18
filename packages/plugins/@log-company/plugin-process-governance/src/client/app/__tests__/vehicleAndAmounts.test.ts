/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { describe, expect, it } from 'vitest';
import { ReexportVehicleFieldModel, vehicleSearch, vehicleLabel } from '../ui/ReexportVehicleFieldModel';
import { decimalText, formatDecimal } from '../../shared/ui/DecimalInput';

describe('Поля процесса', () => {
  it('показывает в реэкспорте госномер без порядкового номера, в том числе у старых ТС', () => {
    const run = { id: '601', run_number: 46 };
    expect(vehicleLabel({ ...run, registration_number_input: 'А 317 КМ' })).toBe('А 317 КМ');
    expect(vehicleLabel({ ...run, vehicle: { registration_number: 'Р 762 МН' } })).toBe('Р 762 МН');
    expect(vehicleLabel(run)).toBe('ТС недоступно');
  });

  it('ищет по госномеру и номеру в CRM, исключая переполнение целого', () => {
    expect(vehicleSearch(' № 46 ')).toEqual({
      $or: [{ run_number: 46 }, { vehicle: { registration_number: { $includes: '46' } } }],
    });
    expect(vehicleSearch('А123')).toEqual({ $or: [{ vehicle: { registration_number: { $includes: 'А123' } } }] });
    expect(vehicleSearch('99999999999')).toEqual({
      $or: [{ vehicle: { registration_number: { $includes: '99999999999' } } }],
    });
    expect(vehicleSearch('  ')).toBeUndefined();
  });
  it('исключает текущую машину только при редактировании, без пустого ID в запросе на создание', () => {
    expect(vehicleSearch('', '')).toBeUndefined();
    expect(vehicleSearch('46', '')).toEqual(vehicleSearch('46'));
    expect(vehicleSearch('', '95')).toEqual({ id: { $ne: '95' } });
    expect(vehicleSearch('46', '95')).toEqual({ ...vehicleSearch('46'), id: { $ne: '95' } });
  });
  it('применяет ограничения и сортировку NocoBase вместе с поиском исходной машины', async () => {
    const scope = { $or: [{ transport_type: 'rail' }, { transport_type: 'road' }] };
    const field = {
      async applyFlow(key: string) {
        expect(key).toBe('selectSettings');
        this.resource = { getFilter: () => scope, getSort: () => ['run_number'] };
      },
      resource: undefined as unknown,
    };
    expect(await ReexportVehicleFieldModel.prototype.vehicleQuery.call(field, '46', '95')).toEqual({
      filter: { $and: [scope, vehicleSearch('46', '95')] },
      sort: ['run_number'],
    });
    expect(await ReexportVehicleFieldModel.prototype.vehicleQuery.call(field, '')).toEqual({
      filter: scope,
      sort: ['run_number'],
    });
  });
  it.each([
    ['2 377,07 руб.', '2377,07'],
    ['2377,07.', '2377,07'],
    ['2377.07,', '2377,07'],
    ['685,263.41', '685263,41'],
    ['685.263,41 ₽', '685263,41'],
    ['1.234.567,89', '1234567,89'],
    ['1,234,567', '1234567'],
    ['1.234.567', '1234567'],
  ])('не сдвигает десятичный разделитель при вставке %s', (input, expected) => {
    expect(decimalText(input, 2)).toBe(expected);
  });
  it('оставляет промежуточную запятую, копейки и точный курс', () => {
    expect(decimalText('2 377.', 2)).toBe('2377,');
    expect(decimalText('2 377,07 ₽', 2)).toBe('2377,07');
    expect(decimalText('0.00000001', 8)).toBe('0,00000001');
    expect(formatDecimal('2377.07')).toBe('2\u00a0377,07');
    expect(formatDecimal(0)).toBe('0,00');
    expect(formatDecimal(null)).toBe('');
    expect(formatDecimal('12.10000000', 3)).toBe('12,1');
    expect(formatDecimal('9.99950000', 3)).toBe('10');
    expect(formatDecimal('0.00949999', 3)).toBe('0,009');
    expect(formatDecimal(0.00000001, 8)).toBe('0,00000001');
  });
});
