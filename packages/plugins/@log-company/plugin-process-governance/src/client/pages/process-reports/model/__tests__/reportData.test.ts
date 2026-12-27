/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import dayjs from 'dayjs';
import { describe, expect, it } from 'vitest';
import { buildSeries, chartStep, dateKey, previousPeriod, type Period } from '../reportData';

describe('Периоды отчёта', () => {
  it.each([
    ['2024-03-01', '2024-03-31', '2024-02-01', '2024-02-29'],
    ['2026-01-01', '2026-03-31', '2025-10-01', '2025-12-31'],
    ['2026-12-22', '2026-12-31', '2026-12-12', '2026-12-21'],
    ['2026-01-01', '2026-01-01', '2025-12-31', '2025-12-31'],
  ])('сопоставляет %s – %s с предшествующим периодом', (start, end, from, to) => {
    expect(previousPeriod([dayjs(start), dayjs(end)]).map(dateKey)).toEqual([from, to]);
  });

  it('суммирует копейки и оставляет пропущенные недели на местах', () => {
    const period: Period = [dayjs('2026-11-18'), dayjs('2027-01-03')];
    const row = { processes: 1, vehicles: 1, cards: 1, invoices: 0, payments: 10 };
    const series = buildSeries(
      [
        { ...row, date: '2026-11-18' },
        { ...row, date: '2026-11-24', payments: 20 },
        { ...row, date: '2027-01-03', payments: 101 },
      ],
      period,
      chartStep(period),
      'payments',
      'Платежи',
      'blue',
    );
    expect(series.total).toBe(1.31);
    expect(series.points.map(({ value }) => value)).toEqual([0.3, 0, 0, 0, 0, 0, 1.01]);
    expect(series.points[6].label).toBe('30.12 – 03.01');
  });
});
