/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type {
  ProcessReport,
  ReportBill,
  ReportDay,
  ReportManager,
  ReportProcess,
  ReportTotals,
} from '../../../shared/processReports';

export interface ReportSelection {
  start: string;
  end: string;
  previousStart: string;
  managerIds: string[];
}

export interface ProcessReportLine {
  process: string;
  date: string | null;
  runId: string;
  plate: string;
  managerId: string;
  bill: ReportBill | null;
}

function safeSum(total: number, value: number | null): number {
  const result = total + (value ?? 0);
  if (!Number.isSafeInteger(result)) throw new RangeError('Report total exceeds the supported range');
  return result;
}

// A shared declaration contributes once per manager, once per process and once to the whole day.
class ReportBucket {
  readonly processes = new Set<string>();
  readonly vehicles = new Map<string, string>();
  readonly cards = new Map<string, ReportBill>();

  constructor(readonly date: string) {}

  add(line: ProcessReportLine) {
    this.processes.add(line.process);
    this.vehicles.set(line.runId, line.plate);
    if (line.bill) this.cards.set(line.bill.id, line.bill);
  }

  totals(): ReportTotals {
    let invoices = 0;
    let payments = 0;
    for (const bill of this.cards.values()) {
      invoices = safeSum(invoices, bill.invoices);
      payments = safeSum(payments, bill.payments);
    }
    return {
      processes: this.processes.size,
      vehicles: this.vehicles.size,
      cards: this.cards.size,
      invoices,
      payments,
    };
  }
}

function addRow(buckets: Map<string, ReportBucket>, key: string, date: string, line: ProcessReportLine): void {
  const bucket = buckets.get(key) ?? new ReportBucket(date);
  bucket.add(line);
  buckets.set(key, bucket);
}

export function buildProcessReport(
  selection: ReportSelection,
  managers: ReportManager[],
  lines: ProcessReportLine[],
): ProcessReport {
  const filter = new Set(selection.managerIds);
  const undated = new Set<string>();
  const days = new Map<string, ReportBucket>();
  const byManager = new Map<string, Map<string, ReportBucket>>();
  for (const line of lines) {
    if (filter.size && !filter.has(line.managerId)) continue;
    if (!line.date) {
      undated.add(line.process);
      continue;
    }
    if (line.date < selection.previousStart || line.date > selection.end) continue;
    addRow(days, line.date, line.date, line);
    if (line.date < selection.start) continue;
    const processes = byManager.get(line.managerId) ?? new Map<string, ReportBucket>();
    addRow(processes, line.process, line.date, line);
    byManager.set(line.managerId, processes);
  }

  const current: ReportDay[] = [];
  const previous: ReportDay[] = [];
  for (const bucket of [...days.values()].sort((a, b) => a.date.localeCompare(b.date))) {
    const target = bucket.date < selection.start ? previous : current;
    target.push({ date: bucket.date, ...bucket.totals() });
  }
  const groups = managers.flatMap((manager) => {
    const processes = byManager.get(manager.id);
    if (!processes) return [];
    const items: ReportProcess[] = [];
    for (const [number, bucket] of processes) {
      const [runId] = bucket.vehicles.keys();
      items.push({
        ...bucket.totals(),
        date: bucket.date,
        number,
        runId,
        plates: [...bucket.vehicles.values()],
        bills: [...bucket.cards.values()].sort((a, b) => Number(a.number) - Number(b.number)),
      });
    }
    return [{ ...manager, items }];
  });
  return { managers, groups, current, previous, undatedProcesses: undated.size };
}
