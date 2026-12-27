/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { ProcessReport, ReportManager } from '../../../shared/processReports';
import { buildProcessReport, type ProcessReportLine, type ReportSelection } from '../../domain/logistics/ProcessReport';

export interface ProcessReportReader {
  read(selection: ReportSelection): Promise<{ managers: ReportManager[]; lines: ProcessReportLine[] }>;
}

export class ReadProcessReport {
  constructor(private readonly reader: ProcessReportReader) {}

  async execute(selection: ReportSelection, canReadAll: boolean): Promise<ProcessReport | null> {
    if (!canReadAll) return null;
    const { managers, lines } = await this.reader.read(selection);
    return buildProcessReport(selection, managers, lines);
  }
}
