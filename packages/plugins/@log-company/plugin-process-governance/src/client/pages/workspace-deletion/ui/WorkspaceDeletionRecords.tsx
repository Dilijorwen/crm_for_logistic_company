/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { DownOutlined, RightOutlined } from '@ant-design/icons';
import { Alert, Button, Card, Checkbox, Empty, Flex, Pagination, Spin, Typography } from 'antd';
import React, { useCallback, useId, useState } from 'react';
import {
  deletionPageSize,
  type DeletionRun,
  type DeletionProcess,
  type DeletionShipment,
  type WorkspaceDeletionApi,
} from '../api/WorkspaceDeletionApi';
import {
  WORKSPACE_DELETION_LIMIT,
  type WorkspaceDeletionBlockReason,
  type WorkspaceDeletionRecord,
} from '../../../../shared/workspaceDeletion';
import { useDeletionPage } from '../model/useDeletionPage';
import type { RecordSelection } from '../model/useDeletionSelection';

const deletionBlockMessage: Record<WorkspaceDeletionBlockReason, string> = {
  processForbidden: 'Для удаления процесса нужны права на все его ТС и карточки ДТ.',
  partialProcess: 'На странице показана только часть процесса. Отметьте нужные ТС и карточки ДТ отдельно.',
  tooLarge: `В процессе больше ${WORKSPACE_DELETION_LIMIT} записей. Удалите часть отдельно.`,
  notFound: 'Запись больше недоступна. Обновите список.',
  forbidden: 'Нет права на удаление.',
  linkedRunForbidden: 'Для удаления нужен доступ ко всем ТС этой карточки ДТ.',
};

function DeletionCheckbox<T extends WorkspaceDeletionRecord>({
  title,
  record,
  selection,
  children,
}: {
  title: string;
  record: T & { blockReason: WorkspaceDeletionBlockReason | null };
  selection: RecordSelection<T>;
  children: React.ReactNode;
}) {
  const descriptionId = useId();
  const checked = selection.selected.has(record.id);
  const reason = record.blockReason && deletionBlockMessage[record.blockReason];
  return (
    <Checkbox
      className="workspace-deletion__choice"
      aria-label={title}
      aria-describedby={reason ? descriptionId : undefined}
      disabled={
        selection.isBusy ||
        selection.inherited?.has(record.id) ||
        (!checked && (Boolean(reason) || selection.isAtLimit))
      }
      checked={checked}
      onChange={(event) => selection.toggle(record, event.target.checked)}
    >
      <Flex vertical gap={2}>
        {children}
        {reason && (
          <Typography.Text id={descriptionId} type="secondary">
            {reason}
          </Typography.Text>
        )}
      </Flex>
    </Checkbox>
  );
}

export function ProcessChoice({
  process,
  selection,
}: {
  process: DeletionProcess;
  selection: RecordSelection<DeletionProcess>;
}) {
  return (
    <DeletionCheckbox record={process} selection={selection} title={`Отметить процесс №${process.number} целиком`}>
      <Typography.Text strong>Процесс №{process.number} целиком</Typography.Text>
      {!process.blockReason && (
        <Typography.Text type="secondary">
          Удалить все ТС ({process.runs.length}) и карточки ДТ ({process.shipments.length}) этого процесса.
        </Typography.Text>
      )}
    </DeletionCheckbox>
  );
}

export function ShipmentChoice({ row, selection }: { row: DeletionShipment; selection: RecordSelection }) {
  return (
    <DeletionCheckbox record={row} selection={selection} title={`Отметить карточку ДТ №${row.number}`}>
      <Typography.Text strong>Карточка ДТ №{row.number}</Typography.Text>
      {row.client !== '—' && <Typography.Text>{row.client}</Typography.Text>}
      <Typography.Text type="secondary">
        Инвойс {row.invoice} · {row.declaration === '—' ? 'ЗВ ' + row.application : 'ДТ ' + row.declaration}
      </Typography.Text>
    </DeletionCheckbox>
  );
}

export function DeletionList<T>({
  state,
  paginationLabel,
  empty,
  error,
  children,
}: {
  state: ReturnType<typeof useDeletionPage<T>>;
  paginationLabel: string;
  empty: string;
  error: string;
  children: (rows: T[]) => React.ReactNode;
}) {
  const { current, page, setPage, reload } = state;
  if (!current) return <Spin aria-label="Загрузка записей" />;
  if (current.error) {
    return <Alert type="error" showIcon message={error} action={<Button onClick={reload}>Повторить</Button>} />;
  }
  if (!current.data) return null;
  return (
    <Flex vertical gap="small">
      {current.data.rows.length ? (
        children(current.data.rows)
      ) : (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={empty} />
      )}
      {(current.data.total > deletionPageSize || page > 1) && (
        <Pagination
          aria-label={paginationLabel}
          className="workspace-deletion__pagination"
          current={page}
          pageSize={deletionPageSize}
          total={current.data.total}
          onChange={setPage}
          showSizeChanger={false}
          showLessItems
          size="small"
        />
      )}
    </Flex>
  );
}

function RunShipments({
  api,
  run,
  selection,
}: {
  api: WorkspaceDeletionApi;
  run: DeletionRun;
  selection: RecordSelection;
}) {
  const load = useCallback((page: number) => api.linkedShipments(run, page), [api, run]);
  const state = useDeletionPage(load);
  return (
    <DeletionList
      state={state}
      paginationLabel={`Страницы карточек ДТ ТС ${run.number}`}
      empty="У ТС нет доступных карточек ДТ."
      error="Не удалось загрузить карточки ДТ ТС."
    >
      {(rows) => (
        <ul className="workspace-deletion__linked">
          {rows.map((row) => (
            <li key={row.id}>
              <ShipmentChoice row={row} selection={selection} />
            </li>
          ))}
        </ul>
      )}
    </DeletionList>
  );
}

export function RunChoice({
  api,
  run,
  canReadShipments,
  runSelection,
  shipmentSelection,
}: {
  api: WorkspaceDeletionApi;
  run: DeletionRun;
  canReadShipments: boolean;
  runSelection: RecordSelection;
  shipmentSelection: RecordSelection;
}) {
  const [isExpanded, setExpanded] = useState(false);
  const shipmentsId = useId();
  const selected = runSelection.selected.has(run.id);
  return (
    <Card
      size="small"
      className={selected ? 'workspace-deletion__run workspace-deletion__run--selected' : 'workspace-deletion__run'}
    >
      <div className="workspace-deletion__run-heading">
        <DeletionCheckbox record={run} selection={runSelection} title={`Отметить ТС ${run.number}`}>
          <Typography.Text strong>ТС {run.number}</Typography.Text>
          <Typography.Text type="secondary">{run.transport}</Typography.Text>
          {(run.managers !== '—' || run.declarants !== '—') && (
            <Typography.Text type="secondary">
              Менеджеры {run.managers} · Декларанты {run.declarants}
            </Typography.Text>
          )}
        </DeletionCheckbox>
        {canReadShipments && (
          <Button
            type="text"
            className="workspace-deletion__run-toggle"
            aria-label={`Карточки ДТ ТС ${run.number}`}
            aria-controls={shipmentsId}
            aria-expanded={isExpanded}
            icon={isExpanded ? <DownOutlined /> : <RightOutlined />}
            onClick={() => setExpanded((value) => !value)}
          >
            <span className="workspace-deletion__run-toggle-label">Карточки ДТ</span>
          </Button>
        )}
      </div>
      {canReadShipments && (
        <div id={shipmentsId} hidden={!isExpanded} className="workspace-deletion__run-shipments">
          {isExpanded && <RunShipments api={api} run={run} selection={shipmentSelection} />}
        </div>
      )}
    </Card>
  );
}
