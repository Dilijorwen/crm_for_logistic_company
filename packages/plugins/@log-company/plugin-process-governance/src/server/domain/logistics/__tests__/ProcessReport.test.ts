/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { describe, expect, it } from 'vitest';
import { UNASSIGNED_MANAGER_ID } from '../../../../shared/processReports';
import { buildProcessReport, type ProcessReportLine } from '../ProcessReport';

const managers = [
  { id: '1', name: 'А' },
  { id: '2', name: 'Б' },
  { id: UNASSIGNED_MANAGER_ID, name: 'Без менеджера' },
];
const period = { previousStart: '2026-11-29', start: '2026-12-01', end: '2026-12-02', managerIds: [] };
const bill = { id: '500', number: '1', invoiceNumber: 'INV-1', status: 'release', invoices: 10050, payments: 499 };
const first: ProcessReportLine = {
  process: '54',
  date: period.start,
  runId: '28',
  plate: 'ТС-1',
  managerId: '1',
  bill,
};
const shared = [
  first,
  { ...first, bill: { ...bill, id: '501', number: '2' } },
  { ...first, runId: '29', plate: 'ТС-2' },
  { ...first, runId: '30', plate: 'ТС-3', managerId: '2' },
];

describe('Отчёт по менеджерам', () => {
  it('считает общую ДТ и процесс один раз в итоге и по разу на каждого основного менеджера', () => {
    const report = buildProcessReport(period, managers, shared);
    expect(report.current).toEqual([
      { date: period.start, processes: 1, vehicles: 3, cards: 2, invoices: 20100, payments: 998 },
    ]);
    expect(report.groups).toMatchObject([
      {
        id: '1',
        items: [
          {
            number: '54',
            runId: '28',
            plates: ['ТС-1', 'ТС-2'],
            vehicles: 2,
            cards: 2,
            invoices: 20100,
            payments: 998,
            bills: [bill, { id: '501' }],
          },
        ],
      },
      {
        id: '2',
        items: [
          {
            number: '54',
            runId: '30',
            plates: ['ТС-3'],
            vehicles: 1,
            cards: 1,
            invoices: 10050,
            payments: 499,
            bills: [bill],
          },
        ],
      },
    ]);
  });

  it('фильтрует ТС и карточки обоих периодов, сохраняет варианты фильтра и включает ТС без карточек', () => {
    const report = buildProcessReport({ ...period, managerIds: ['2', UNASSIGNED_MANAGER_ID] }, managers, [
      ...shared,
      {
        ...first,
        process: '55',
        date: period.end,
        runId: '31',
        plate: 'ТС-4',
        managerId: UNASSIGNED_MANAGER_ID,
        bill: null,
      },
      {
        ...first,
        process: '51',
        date: period.previousStart,
        runId: '26',
        managerId: '2',
        bill: { ...bill, id: '499', invoices: null, payments: 0 },
      },
      { ...first, process: '50', date: '2026-11-30' },
      { ...first, process: '40', date: '2026-11-28', managerId: '2' },
      { ...first, process: '60', date: '2026-12-03', managerId: '2' },
    ]);
    expect(report.managers).toEqual(managers);
    expect(report.current).toEqual([
      { date: period.start, processes: 1, vehicles: 1, cards: 1, invoices: 10050, payments: 499 },
      { date: period.end, processes: 1, vehicles: 1, cards: 0, invoices: 0, payments: 0 },
    ]);
    expect(report.previous).toEqual([
      { date: period.previousStart, processes: 1, vehicles: 1, cards: 1, invoices: 0, payments: 0 },
    ]);
    expect(report.groups).toMatchObject([
      { id: '2', items: [{ number: '54', plates: ['ТС-3'] }] },
      { id: UNASSIGNED_MANAGER_ID, items: [{ number: '55', bills: [] }] },
    ]);
  });

  it('не заменяет неизвестную дату датой ТС и не приравнивает пропуски к нулю в карточке', () => {
    const report = buildProcessReport(period, managers, [
      ...shared.map((line) => ({ ...line, date: null })),
      { ...first, process: '55', bill: { ...bill, id: '502', invoices: null, payments: 0 } },
    ]);
    expect(report.undatedProcesses).toBe(1);
    expect(report.previous).toEqual([]);
    expect(report.current).toMatchObject([{ processes: 1, invoices: 0, payments: 0 }]);
    expect(report.groups[0].items[0].bills[0]).toMatchObject({ invoices: null, payments: 0 });
  });

  it('отклоняет сумму за пределами точности целых чисел', () => {
    expect(() =>
      buildProcessReport(period, managers, [
        first,
        { ...first, bill: { ...bill, id: '501', invoices: Number.MAX_SAFE_INTEGER } },
      ]),
    ).toThrow(RangeError);
  });
});
