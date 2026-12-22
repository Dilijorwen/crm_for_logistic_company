/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import {
  CaretDownOutlined,
  CaretRightOutlined,
  SortAscendingOutlined,
  SortDescendingOutlined,
} from '@ant-design/icons';
import type { TableBlockModel } from '@nocobase/client';
import { Button, Flex, Space, Tooltip, Typography } from 'antd';
import React, { useState } from 'react';
import type { WorkspaceTripOrder, WorkspaceTrip } from '../../../../shared/workspace';
import { openWorkspaceRun } from '../../../features/workspace-actions';
import { uniqueShipmentCount, vehicleCount, workspaceRecordIds } from '../../../shared/lib';
import { processKey } from '../model/workspaceGroups';
import { WorkspaceRunHeader } from './WorkspaceRunHeader';
import { useWorkspaceTable } from '../model/WorkspaceTableContext';

export function WorkspaceVehicleSort({ table }: { table: TableBlockModel }) {
  const resource = table.resource;
  const [order, setOrder] = useState<WorkspaceTripOrder>(
    () => resource.getRequestParameter('workspaceTripOrder') || 'recent',
  );
  const [pending, setPending] = useState(false);
  const next = order === 'recent' ? 'oldest' : 'recent';
  const label = next === 'oldest' ? 'Сначала старые ТС' : 'Сначала новые ТС';
  async function change(event: React.MouseEvent) {
    event.stopPropagation();
    if (pending) return;
    const page = resource.getPage();
    setPending(true);
    function apply(direction: WorkspaceTripOrder, current: number) {
      resource.addRequestParameter('workspaceTripOrder', direction);
      resource.setPage(current);
      setOrder(direction);
    }
    try {
      apply(next, 1);
      await resource.refresh();
    } catch {
      apply(order, page);
      table.context.message.error('Не удалось обновить список. Повторите попытку.');
    } finally {
      setPending(false);
    }
  }
  return (
    <Tooltip title={label}>
      <Button
        type="text"
        size="small"
        aria-label={label}
        loading={pending}
        onClick={change}
        icon={order === 'recent' ? <SortDescendingOutlined /> : <SortAscendingOutlined />}
      />
    </Tooltip>
  );
}

export function ClientProcessToolbar({
  folded,
  setFolded,
}: {
  folded: ReadonlySet<string>;
  setFolded(keys: ReadonlySet<string>): void;
}) {
  const { groups } = useWorkspaceTable();
  const keys = new Set(groups.flatMap(({ trip }) => (trip ? [processKey(trip)] : [])));
  const collapsed = [...keys].every((key) => folded.has(key));
  const form = new Intl.PluralRules('ru').select(keys.size);
  const label = form === 'one' ? 'процесс' : form === 'few' ? 'процесса' : 'процессов';
  return (
    <Flex wrap align="center" justify="space-between" gap="small" className="lc-process-toolbar">
      <Space wrap>
        <Typography.Text strong style={{ fontSize: 16 }}>
          Процессы
        </Typography.Text>
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          {keys.size} {label} · {vehicleCount(groups.length)}
        </Typography.Text>
      </Space>
      <Button size="small" type="link" onClick={() => setFolded(collapsed ? new Set() : keys)}>
        {collapsed ? 'Развернуть все' : 'Свернуть все'}
      </Button>
    </Flex>
  );
}

export function ProcessSummary({ trip }: { trip: WorkspaceTrip }) {
  const { groups, client } = useWorkspaceTable();
  const visible = groups.filter((group) => group.trip === trip);
  if (client) {
    const cards = new Set(
      visible.flatMap((group) => group.shipments.map((row) => workspaceRecordIds(row.id)?.shipmentId)),
    );
    return (
      <Typography.Text type="secondary">
        {vehicleCount(visible.length)} · {uniqueShipmentCount(cards.size)}
      </Typography.Text>
    );
  }
  return (
    <Space wrap size={4}>
      {visible.map((group) => (
        <WorkspaceRunHeader key={group.id} group={group} folded />
      ))}
    </Space>
  );
}

export function TripCell({ trip, folded, toggle }: { trip?: WorkspaceTrip; folded: boolean; toggle(): void }) {
  const state = useWorkspaceTable();
  if (!trip) return <Typography.Text type="secondary">—</Typography.Text>;
  const title = trip.number ? 'Процесс №' + trip.number : 'Процесс';
  const visible = state.groups.find((group) => trip.runIds.includes(group.id));
  return (
    <>
      {!state.client && (
        <button
          type="button"
          className="lc-process-overview"
          aria-label={'Краткая информация · ' + title}
          onClick={(event) => {
            event.stopPropagation();
            state.selectRun(visible?.id);
          }}
        />
      )}
      <div className="lc-process-title">
        <Button
          type="text"
          size="small"
          aria-expanded={!folded}
          aria-label={(folded ? 'Развернуть' : 'Свернуть') + ' ' + title.toLowerCase()}
          icon={folded ? <CaretRightOutlined /> : <CaretDownOutlined />}
          onClick={(event) => {
            event.stopPropagation();
            toggle();
          }}
        />
        {state.client && !state.client.openRow ? (
          <strong>{trip.number ? '№' + trip.number : title}</strong>
        ) : (
          <Button
            type="link"
            size="small"
            aria-label={title}
            onClick={(event) => {
              event.stopPropagation();
              if (state.client) return visible && state.client.openRow?.(visible.row);
              return openWorkspaceRun(state.table, trip.runIds[0]);
            }}
          >
            {state.client && trip.number ? '№' + trip.number : title}
          </Button>
        )}
      </div>
    </>
  );
}
