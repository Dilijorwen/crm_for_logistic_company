/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to https://www.nocobase.com/agreement.
 */

import React, { useEffect, useRef, useState } from 'react';
import { DownOutlined } from '@ant-design/icons';
import { App, Button, Dropdown, type MenuProps, Space, Typography } from 'antd';
import type { TableBlockModel } from '@nocobase/client';
import { syncRequestErrorMessage, syncResultMessage } from '../../../features/permit-document-sync';
import { getWorkspaceSection, type ManualWorkspaceSection, type WorkspaceSection } from '../model/workspaceSection';

type RowAction = ManualWorkspaceSection | 'sync';
type UpdatePermission = 'allowed' | 'unchecked' | 'denied';

interface PermitWorkspaceActionsProps {
  table: TableBlockModel;
  section: WorkspaceSection;
  record: { category?: unknown; internal_number?: unknown; workspace_manual?: unknown };
}

function moveErrorMessage(error: unknown): string {
  const status = (error as { response?: { status?: number } } | null)?.response?.status;
  if (status === 401) return 'Сессия закончилась. Войдите в CRM и повторите перенос.';
  if (status === 403) return 'Недостаточно прав для переноса этого документа.';
  if (status === 404) return 'Документ не найден или недоступен. Обновите таблицу.';
  return 'Не удалось перенести документ. Повторите попытку.';
}

export function PermitWorkspaceActions({ table, section, record }: PermitWorkspaceActionsProps) {
  const { message } = App.useApp();
  const resource = table.resource;
  const rawId: unknown = table.collection.getFilterByTK(record);
  const id = typeof rawId === 'number' || typeof rawId === 'string' ? rawId : undefined;
  const dataSourceKey = resource.getDataSourceKey();
  const allowedActions = resource.getMeta('allowedActions');
  const searchNeedsRecordScope =
    Boolean(resource.getRequestParameter('searchTerm')) &&
    !(Array.isArray(allowedActions?.view) && allowedActions.view.some((key: unknown) => String(key) === String(id)));
  const [permission, setPermission] = useState<UpdatePermission>('denied');
  const [loading, setLoading] = useState(false);
  const inFlight = useRef(false);

  useEffect(() => {
    let active = true;
    setPermission('denied');
    if (id !== undefined) {
      table.context
        .aclCheck({
          dataSourceKey,
          resourceName: table.collection.name,
          actionName: 'update',
          recordPkValue: id,
          allowedActions: searchNeedsRecordScope ? undefined : allowedActions,
        })
        .then((allowed: boolean) => {
          if (active && allowed) setPermission(searchNeedsRecordScope ? 'unchecked' : 'allowed');
        })
        .catch(() => {
          if (active) message.error('Не удалось проверить права на изменение документа. Обновите таблицу.');
        });
    }
    return () => {
      active = false;
    };
  }, [table, id, dataSourceKey, allowedActions, searchNeedsRecordScope, message]);

  async function checkRecordPermission(open: boolean): Promise<void> {
    if (!open || id === undefined || permission !== 'unchecked' || inFlight.current) return;
    inFlight.current = true;
    try {
      // Indexed search may keep ACL metadata from a different page. Load the standard record scope on demand.
      const { data } = await table.context.api.request({
        url: '/permit_documents:get',
        method: 'get',
        params: { filterByTk: id, fields: [table.collection.filterTargetKey].flat() },
        headers: { 'X-Data-Source': dataSourceKey, 'X-With-ACL-Meta': 'true' },
        skipNotify: true,
      });
      const scope = data?.meta?.allowedActions;
      const allowed =
        scope &&
        (await table.context.aclCheck({
          dataSourceKey,
          resourceName: table.collection.name,
          actionName: 'update',
          recordPkValue: id,
          allowedActions: scope,
        }));
      setPermission(allowed ? 'allowed' : 'denied');
      if (!allowed) message.error('Недостаточно прав для изменения этого документа.');
    } catch {
      message.error('Не удалось проверить права на изменение документа. Повторите попытку.');
    } finally {
      inFlight.current = false;
    }
  }

  async function run(action: RowAction): Promise<void> {
    if (permission !== 'allowed' || id === undefined || inFlight.current) return;
    const isSync = action === 'sync';
    const api = table.context.api;
    const headers = { 'X-Data-Source': dataSourceKey };
    inFlight.current = true;
    setLoading(true);
    try {
      try {
        if (isSync) {
          const response = await api.request({
            url: `/permit_documents:sync/${encodeURIComponent(String(id))}`,
            method: 'post',
            headers,
            skipNotify: true,
          });
          const feedback = syncResultMessage(response);
          message[feedback.type](feedback.message);
        } else {
          await api.request({
            url: '/permit_documents:moveWorkspaceSection',
            method: 'post',
            params: { filterByTk: id },
            data: { section: action },
            headers,
            skipNotify: true,
          });
          message.success(action === 'archived' ? 'Документ перенесён в архив' : 'Документ возвращён в действующие');
          const sameRow = (row: unknown) => String(table.collection.getFilterByTK(row)) === String(id);
          resource.setSelectedRows(resource.getSelectedRows().filter((row: unknown) => !sameRow(row)));
          if (getWorkspaceSection(table) === section && resource.getData().length === 1 && resource.getPage() > 1) {
            if (resource.getData().some(sameRow)) resource.setPage(resource.getPage() - 1);
          }
        }
      } catch (error) {
        message.error(isSync ? syncRequestErrorMessage(error) : moveErrorMessage(error));
        if (!isSync) return;
      }
      try {
        await resource.refresh();
      } catch {
        message.warning('Не удалось обновить таблицу. Нажмите «Обновить», чтобы увидеть результат.');
      }
    } finally {
      inFlight.current = false;
      setLoading(false);
    }
  }

  const items: MenuProps['items'] = [];
  if (record.category === 'ordinary' || record.category === 'rented') {
    items.push({ key: 'sync', label: 'Проверить сейчас' });
  }
  if (section !== 'archived') items.push({ key: 'archived', label: 'В архив' });
  if (section !== 'active') items.push({ key: 'active', label: 'Вернуть в действующие' });

  const name = record.internal_number ?? id;
  return (
    <Space direction="vertical" size={2}>
      {permission !== 'denied' && (
        <Dropdown
          trigger={['click']}
          onOpenChange={checkRecordPermission}
          menu={{
            items:
              permission === 'unchecked' ? [{ key: 'permission', label: 'Проверка прав…', disabled: true }] : items,
            onClick: ({ key, domEvent }) => {
              domEvent.stopPropagation();
              if (key === 'active' || key === 'archived' || key === 'sync') return run(key);
            },
          }}
        >
          <Button
            size="small"
            loading={loading}
            aria-label={`Действия для документа ${name}`}
            onClick={(event) => event.stopPropagation()}
          >
            Действия <DownOutlined />
          </Button>
        </Dropdown>
      )}
      {record.workspace_manual === true && <Typography.Text type="secondary">Ручной перенос</Typography.Text>}
    </Space>
  );
}
