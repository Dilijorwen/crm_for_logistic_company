/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { type ChartSeries, ReportCharts } from '../ReportCharts';

function series(name: string, values: number[], month = '12'): ChartSeries {
  return {
    name,
    color: 'blue',
    points: values.map((value, i) => ({ value, label: `${String(i + 1).padStart(2, '0')}.${month}` })),
    total: values.reduce((a, b) => a + b, 0),
  };
}

const report = {
  title: 'ТС',
  unit: '',
  current: series('Декабрь', [2, 0, 7]),
  previous: series('Ноябрь', [5, 3], '11'),
  managers: [series('Иван', [2, 0, 0]), series('Мария', [0, 0, 7])],
};

describe('Графики по процессам', () => {
  afterEach(cleanup);

  it('показывает прошлый период только на общем графике, включая месяцы разной длины', () => {
    render(<ReportCharts {...report} />);
    const trend = screen.getByRole('slider', { name: 'ТС' });
    const managers = screen.getByRole('region', { name: 'ТС по менеджерам' });
    expect(within(managers).queryByText('Ноябрь')).not.toBeInTheDocument();
    expect(screen.getByText('Ноябрь')).toBeInTheDocument();
    fireEvent.keyDown(trend, { key: 'End' });
    expect(trend).toHaveAttribute('aria-valuetext', '03.12 — 7, 02.11 — 3');
    fireEvent.keyDown(trend, { key: 'ArrowLeft' });
    expect(trend).toHaveAttribute('aria-valuenow', '1');
    fireEvent.keyDown(trend, { key: 'Escape' });
    expect(trend).toHaveAttribute('aria-valuenow', '0');
  });

  it('позволяет выбрать все дни января при сравнении с коротким февралём', () => {
    const days = Array.from({ length: 31 }, (_, i) => i + 1);
    render(
      <ReportCharts
        {...report}
        current={series('Февраль', days.slice(0, 28), '02')}
        previous={series('Январь', days, '01')}
      />,
    );
    const trend = screen.getByRole('slider', { name: 'ТС' });
    fireEvent.keyDown(trend, { key: 'Home' });
    for (const day of days) {
      expect(trend).toHaveAttribute(
        'aria-valuetext',
        expect.stringContaining(`${String(day).padStart(2, '0')}.01 — ${day}`),
      );
      fireEvent.keyDown(trend, { key: 'ArrowRight' });
    }
    expect(trend).toHaveAttribute('aria-valuetext', '28.02 — 28, 31.01 — 31');
    Object.defineProperty(trend, 'getBoundingClientRect', { value: () => ({ left: 0, width: 640 }) });
    fireEvent(trend, new MouseEvent('pointermove', { bubbles: true, clientX: 321 }));
    expect(trend).toHaveAttribute('aria-valuetext', expect.stringContaining('16.01 — 16'));
  });

  it('позволяет выделить сотрудника и сбрасывает выделение после смены состава и показателя', () => {
    const { rerender } = render(<ReportCharts {...report} />);
    const legend = screen.getByRole('button', { name: /Мария/ });
    fireEvent.click(legend);
    expect(legend).toHaveAttribute('aria-pressed', 'true');
    const chart = screen.getByRole('slider', { name: 'ТС по менеджерам' });
    fireEvent.keyDown(chart, { key: 'End' });
    expect(chart).toHaveAttribute('aria-valuetext', '03.12 Мария — 7');
    rerender(
      <ReportCharts
        title="Сумма инвойсов"
        unit="$"
        current={series('Январь', [1.25, 4], '01')}
        managers={[series('Иван', [1.25, 4], '01')]}
      />,
    );
    expect(screen.getByRole('slider', { name: 'Сумма инвойсов по менеджерам, $' })).toHaveAttribute(
      'aria-valuetext',
      '01.01 Иван — 1,25 $',
    );
    expect(screen.queryByText('Ноябрь')).not.toBeInTheDocument();
  });

  it('выводит подписанные полосы за один день и корректно показывает нулевое значение', () => {
    const current = series('01.12', [2]);
    render(
      <ReportCharts
        {...report}
        current={current}
        previous={series('30.11', [0])}
        managers={[series('Иван', [0]), series('Мария', [2])]}
      />,
    );
    expect(screen.queryByRole('slider')).not.toBeInTheDocument();
    const managers = within(screen.getByRole('region', { name: 'ТС по менеджерам' }));
    expect(managers.getByText('0')).toBeInTheDocument();
    expect(managers.getByText('2')).toBeInTheDocument();
    expect(managers.queryByText('30.11')).not.toBeInTheDocument();
  });

  it('показывает пустое состояние и корректно обрабатывает несколько десятков нулевых рядов', () => {
    const { rerender } = render(<ReportCharts {...report} current={series('Декабрь', [])} managers={[]} />);
    expect(screen.getAllByText('За этот период данных нет')).toHaveLength(2);
    const managers = Array.from({ length: 32 }, (_, i) => series('Сотрудник ' + i, [0, 0]));
    rerender(<ReportCharts {...report} current={series('Декабрь', [0, 0])} managers={managers} />);
    const chart = screen.getByRole('slider', { name: 'ТС по менеджерам' });
    fireEvent.keyDown(chart, { key: 'End' });
    expect(screen.getByText('Ещё 27')).toBeInTheDocument();
    expect(chart).toHaveAttribute('aria-valuetext', expect.stringContaining('Сотрудник 31 — 0'));
  });
});
