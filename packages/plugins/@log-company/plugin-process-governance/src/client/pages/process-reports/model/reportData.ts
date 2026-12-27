/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import dayjs, { type Dayjs } from 'dayjs';
import {
  PROCESS_REPORT_TIMEZONE,
  type ReportDay,
  type ReportTotals,
  type ReportGroup,
} from '../../../../shared/processReports';

export const metrics = {
  processes: { label: 'Процессы', short: 'Процессы', unit: '' },
  vehicles: { label: 'ТС', short: 'ТС', unit: '' },
  cards: { label: 'Карточки ДТ', short: 'ДТ', unit: '' },
  invoices: { label: 'Сумма инвойсов', short: 'Инвойсы', unit: '$' },
  payments: { label: 'Таможенные платежи', short: 'Платежи', unit: '₽' },
} satisfies Record<keyof ReportTotals, { label: string; short: string; unit: string }>;
export type Metric = keyof ReportTotals;
export const metricKeys = Object.keys(metrics) as Metric[];
export type Period = [Dayjs, Dayjs];
export const dateKey = (date: Dayjs) => date.format('YYYY-MM-DD');

export function reportToday() {
  const zonedDate = new Intl.DateTimeFormat('sv-SE', { timeZone: PROCESS_REPORT_TIMEZONE }).format(new Date());
  return dayjs(zonedDate);
}

export function previousPeriod([start, end]: Period): Period {
  const fullMonths = start.date() === 1 && end.date() === end.daysInMonth();
  const previous = fullMonths
    ? start.subtract(end.startOf('month').diff(start.startOf('month'), 'month') + 1, 'month')
    : start.subtract(end.startOf('day').diff(start.startOf('day'), 'day') + 1, 'day');
  return [previous, start.subtract(1, 'day')];
}

export function periodCaption([start, end]: Period) {
  return start.isSame(end, 'date')
    ? start.format('DD.MM.YYYY')
    : start.format('DD.MM.YYYY') + ' – ' + end.format('DD.MM.YYYY');
}

const numbers = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
const displayValue = (value: number, metric: Metric) => (metrics[metric].unit ? value / 100 : value);
export function formatValue(value: number | null, metric: Metric, withUnit = false) {
  if (value === null) return '—';
  const unit = metrics[metric].unit;
  return numbers.format(displayValue(value, metric)) + (withUnit && unit ? ' ' + unit : '');
}

export function totals(rows: ReportTotals[]): ReportTotals {
  const result = { processes: 0, vehicles: 0, cards: 0, invoices: 0, payments: 0 };
  for (const row of rows) {
    for (const key of metricKeys) result[key] += row[key];
  }
  return result;
}

export function rankedManagers(groups: ReportGroup[], metric: Metric) {
  return groups
    .map((group) => ({ ...group, stats: totals(group.items) }))
    .sort(
      (a, b) => b.stats[metric] - a.stats[metric] || a.name.localeCompare(b.name, 'ru') || a.id.localeCompare(b.id),
    );
}

export function chartStep([start, end]: Period) {
  const days = end.diff(start, 'days') + 1;
  if (days <= 45) return 'day';
  if (days <= 140) return 'week';
  return days <= 1096 ? 'month' : 'year';
}

const months = ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
export function buildSeries(
  rows: ReportDay[],
  period: Period,
  step: ReturnType<typeof chartStep>,
  metric: Metric,
  name: string,
  color: string,
) {
  const [start, end] = period;
  const buckets = new Map<string, number>();
  const points: { label: string; value: number }[] = [];
  let total = 0;
  // Empty slots are kept so the same calendar days line up for all managers.
  for (let date = start; !date.isAfter(end, 'day'); ) {
    const next = step === 'week' ? date.add(7, 'day') : date.startOf(step).add(1, step);
    const last = next.isAfter(end, 'day') ? end : next.subtract(1, 'day');
    let label = date.format('DD.MM');
    if (step === 'week' && !date.isSame(last, 'day')) label += ' – ' + last.format('DD.MM');
    if (step === 'month') label = months[date.month()] + ' ' + date.year();
    if (step === 'year') label = String(date.year());
    buckets.set(dateKey(date), points.length);
    points.push({ label, value: 0 });
    date = next;
  }
  for (const row of rows) {
    const date = dayjs(row.date);
    const first = step === 'week' ? start.add(Math.floor(date.diff(start, 'day') / 7) * 7, 'day') : date.startOf(step);
    const index = buckets.get(dateKey(first.isBefore(start, 'day') ? start : first));
    if (index === undefined) continue;
    points[index].value += row[metric];
    total += row[metric];
  }
  return {
    name,
    color,
    total: displayValue(total, metric),
    points: points.map((p) => ({ ...p, value: displayValue(p.value, metric) })),
  };
}
