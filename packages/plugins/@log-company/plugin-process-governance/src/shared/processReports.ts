/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

export const PROCESS_REPORT_TIMEZONE = 'Asia/Vladivostok';
export const UNASSIGNED_MANAGER_ID = 'unassigned';

export interface ReportManager {
  id: string;
  name: string;
}

/** All monetary values in the report are integer hundredths. */
export interface ReportTotals {
  processes: number;
  vehicles: number;
  cards: number;
  invoices: number;
  payments: number;
}

export interface ReportDay extends ReportTotals {
  date: string;
}

export interface ReportBill {
  id: string;
  number: string;
  invoiceNumber: string;
  status: string;
  invoices: number | null;
  payments: number | null;
}

export interface ReportProcess extends ReportTotals {
  number: string;
  date: string;
  runId: string;
  plates: string[];
  bills: ReportBill[];
}

export interface ReportGroup extends ReportManager {
  items: ReportProcess[];
}

export interface ProcessReport {
  managers: ReportManager[];
  current: ReportDay[];
  previous: ReportDay[];
  groups: ReportGroup[];
  undatedProcesses: number;
}
