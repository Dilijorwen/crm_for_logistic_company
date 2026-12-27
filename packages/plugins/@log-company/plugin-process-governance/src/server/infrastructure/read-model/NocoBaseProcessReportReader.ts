/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Database } from '@nocobase/database';
import { QueryTypes } from 'sequelize';
import { PROCESS_REPORT_TIMEZONE, UNASSIGNED_MANAGER_ID } from '../../../shared/processReports';
import type { ProcessReportReader } from '../../application/logistics/ReadProcessReport';
import type { ProcessReportLine, ReportSelection } from '../../domain/logistics/ProcessReport';

interface ManagerRow {
  id: string | null;
  name: string | null;
}

interface ProcessRow {
  process: string;
  date: string | null;
  runId: string;
  managerId: string | null;
  plate: string;
  cardId: string | null;
  cardNumber: string | null;
  invoiceNumber: string | null;
  status: string | null;
  invoices: string | null;
  payments: string | null;
}

function reportLine(row: ProcessRow): ProcessReportLine {
  return {
    process: row.process,
    date: row.date,
    runId: row.runId,
    managerId: row.managerId ?? UNASSIGNED_MANAGER_ID,
    plate: row.plate,
    bill:
      row.cardId === null
        ? null
        : {
            id: row.cardId,
            number: row.cardNumber ?? '',
            invoiceNumber: row.invoiceNumber ?? '',
            status: row.status ?? '',
            invoices: row.invoices === null ? null : Number(row.invoices),
            payments: row.payments === null ? null : Number(row.payments),
          },
  };
}

/**
 * The membership table is maintained by planTripNumbers. It includes linked vehicles without
 * declarations and excludes isolated vehicles. Only callers with unrestricted source ACLs may read it.
 */
export class NocoBaseProcessReportReader implements ProcessReportReader {
  constructor(private readonly db: Database) {}

  async read({ previousStart, end }: ReportSelection) {
    return this.db.sequelize.transaction(async (transaction) => {
      await this.db.sequelize.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY', { transaction });
      await this.db.sequelize.query('SET LOCAL jit = off', { transaction });
      const managers = await this.db.sequelize.query<ManagerRow>(
        `SELECT DISTINCT run.manager_id::text AS id, COALESCE(NULLIF(employee.nickname, ''), employee.username) AS name
         FROM logistics_trip_memberships membership
         JOIN transport_runs run ON run.id = membership.transport_run_id
         LEFT JOIN users employee ON employee.id = run.manager_id
         ORDER BY name NULLS LAST, id`,
        { transaction, type: QueryTypes.SELECT },
      );
      const rows = await this.db.sequelize.query<ProcessRow>(
        `SELECT membership.trip_number::text AS process,
                to_char(dates.created_at AT TIME ZONE :zone, 'YYYY-MM-DD') AS date,
                run.id::text AS "runId", run.manager_id::text AS "managerId", item.registration_number AS plate,
                item.shipment_id::text AS "cardId", item.process_card_number::text AS "cardNumber",
                item.invoice_number AS "invoiceNumber", item.status,
                ROUND(item.invoice_value::text::numeric * 100)::text AS invoices,
                ROUND(item.customs_payments_amount::text::numeric * 100)::text AS payments
         FROM logistics_trip_memberships membership
         JOIN transport_runs run ON run.id = membership.transport_run_id
         JOIN logistics_work_items item ON item.run_id = run.id
         LEFT JOIN logistics_process_dates dates ON dates.trip_number = membership.trip_number
         WHERE dates.created_at IS NULL OR (
           dates.created_at >= CAST(:previousStart AS timestamp) AT TIME ZONE :zone AND
           dates.created_at < (CAST(:end AS date) + 1)::timestamp AT TIME ZONE :zone
         )
         ORDER BY dates.created_at DESC NULLS LAST, membership.trip_number DESC, run."createdAt" DESC NULLS LAST, run.id DESC`,
        { transaction, type: QueryTypes.SELECT, replacements: { previousStart, end, zone: PROCESS_REPORT_TIMEZONE } },
      );
      return {
        managers: managers.map(({ id, name }) =>
          id === null ? { id: UNASSIGNED_MANAGER_ID, name: 'Без менеджера' } : { id, name: name || 'Менеджер № ' + id },
        ),
        lines: rows.map(reportLine),
      };
    });
  }
}
