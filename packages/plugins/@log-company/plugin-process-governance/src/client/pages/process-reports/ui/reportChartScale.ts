/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

export type ChartSeries = {
  name: string;
  color: string;
  points: { label: string; value: number }[];
  total: number;
};

const formatter = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
export const chartNumber = (value: number, unit = '') => formatter.format(value) + (unit ? ' ' + unit : '');

export function chartScale(series: ChartSeries[], width: number) {
  const values = series.flatMap(({ points }) => points.map(({ value }) => value));
  const min = Math.min(0, ...values);
  const max = Math.max(0, ...values);
  const roughStep = (max - min) / 5 || 1;
  const magnitude = 10 ** Math.floor(Math.log10(roughStep));
  const multiple = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((n) => magnitude * n >= roughStep) ?? 10;
  const step = values.every(Number.isInteger) ? Math.ceil(multiple * magnitude) : Math.max(0.01, multiple * magnitude);
  const low = Math.floor(min / step);
  const high = Math.ceil(max / step) || (low === 0 ? 1 : 0);
  const ticks = Array.from({ length: high - low + 1 }, (_, index) => (index + low) * step);
  const left = Math.max(34, ...ticks.map((tick) => chartNumber(tick).length * 7 + 12));
  const span = Math.max(1, width - left - 32);
  const bottom = 158;
  const x = (index: number, count: number) => left + (span * index) / Math.max(1, count - 1);
  const y = (value: number) => bottom - ((bottom - 10) * (value / step - low)) / (high - low);

  const points = series[0].points;
  const count = Math.min(points.length, Math.max(2, Math.floor(span / 72) + 1));
  const labels = Array.from({ length: count }, (_, position) => {
    const index = Math.round((position * (points.length - 1)) / Math.max(1, count - 1));
    return { x: x(index, points.length), label: points[index].label.split(' – ')[0] };
  });

  // Горизонтальные касательные не создают ложных пиков между соседними значениями.
  const paths = series.map(({ points }) =>
    points
      .map(({ value }, i) => {
        const end = x(i, points.length);
        if (!i) return `M${end} ${y(value)}`;
        const start = x(i - 1, points.length);
        const handle = (end - start) * 0.36;
        return `C${start + handle} ${y(points[i - 1].value)} ${end - handle} ${y(value)} ${end} ${y(value)}`;
      })
      .join(''),
  );

  return { left, span, x, y, labels, ticks, paths };
}
