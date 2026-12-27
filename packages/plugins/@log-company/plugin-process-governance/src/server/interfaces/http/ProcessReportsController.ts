/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Context, Next } from '@nocobase/actions';
import type { Plugin } from '@nocobase/server';
import { LOGISTICS_COLLECTIONS } from '../../../shared/logistics';
import { UNASSIGNED_MANAGER_ID } from '../../../shared/processReports';
import type { ReadProcessReport } from '../../application/logistics/ReadProcessReport';
import type { ReportSelection } from '../../domain/logistics/ProcessReport';

const MAX_MANAGERS = 200;
const SOURCES = [LOGISTICS_COLLECTIONS.workItems, LOGISTICS_COLLECTIONS.runs, LOGISTICS_COLLECTIONS.shipments, 'users'];

function canReadAll(context: Context): boolean {
  const { currentRole, currentRoles } = context.state;
  const active = currentRole && currentRole !== '__union__' && currentRole !== 'union' ? [currentRole] : currentRoles;
  if (!Array.isArray(active) || !active.includes('root')) return false;
  // This read model relies on the complete process graph. Deny a scoped grant, even for one field.
  return SOURCES.every((resource) => {
    const permission = context.can?.({ resource, action: 'list' });
    return permission?.role === 'root' && !Object.keys(permission.params ?? {}).length;
  });
}

function isDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function readSelection(params: Record<string, unknown>): ReportSelection | null {
  const { start, end, previousStart, managerIds = '' } = params;
  if (!isDate(start) || !isDate(end) || !isDate(previousStart) || end < start || previousStart >= start) return null;
  if (typeof managerIds !== 'string' || managerIds.length > MAX_MANAGERS * 20) return null;
  const ids = managerIds ? managerIds.split(',') : [];
  if (ids.length > MAX_MANAGERS || ids.some((id) => id !== UNASSIGNED_MANAGER_ID && !/^[1-9]\d{0,18}$/.test(id)))
    return null;
  return { start, end, previousStart, managerIds: [...new Set(ids)] };
}

export class ProcessReportsController {
  constructor(
    private readonly plugin: Plugin,
    private readonly report: ReadProcessReport,
  ) {}

  register() {
    this.plugin.app.resourceManager.define({
      name: 'processReports',
      actions: { overview: this.overview },
    });
  }

  private readonly overview = async (context: Context, next: Next) => {
    if (!context.state.currentUser) return context.throw(401, 'Войдите в CRM для просмотра отчёта.');
    if (context.method !== 'GET') return context.throw(405);
    const selection = readSelection(context.action.params);
    if (!selection) return context.throw(400, 'Проверьте период отчёта и выбранных менеджеров.');
    let result;
    try {
      result = await this.report.execute(selection, canReadAll(context));
    } catch (error) {
      this.plugin.app.logger.error('[processReports:overview] Failed to read report', {
        requestId: context.state.requestId,
        name: error instanceof Error ? error.name : 'UnknownError',
      });
      return context.throw(500, 'Не удалось получить данные отчёта.');
    }
    if (!result) return context.throw(403, 'Нет доступа к отчёту по менеджерам.');
    context.set('Cache-Control', 'private, no-store');
    context.body = result;
    await next();
  };
}
