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
  FileTextOutlined,
  LinkOutlined,
  SortAscendingOutlined,
  SortDescendingOutlined,
  TruckOutlined,
} from '@ant-design/icons';
import type { TableBlockModel } from '@nocobase/client';
import { Button, Space, Tooltip, Typography } from 'antd';
import React, { useState } from 'react';
import type { WorkspaceTripOrder, WorkspaceTrip } from '../../../../shared/workspace';
import { openWorkspaceRun } from '../../../features/workspace-actions';
import { vehicleCount, uniqueShipmentCount } from '../../../shared/lib';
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

export function ProcessSummary({ trip, runId }: { trip: WorkspaceTrip; runId: string }) {
  const { selectRun } = useWorkspaceTable();
  const seen = new Set<string>();
  const shared = new Set<string>();
  for (const vehicle of trip.vehicles ?? []) {
    for (const id of vehicle.shipmentIds) {
      if (seen.has(id)) shared.add(id);
      seen.add(id);
    }
  }
  const count = shared.size;
  const plural = new Intl.PluralRules('ru').select(count);
  return (
    <Button
      type="text"
      className="lc-process-summary"
      onClick={(event) => {
        event.stopPropagation();
        selectRun(runId);
      }}
    >
      <Space wrap size="middle">
        <span>
          <TruckOutlined /> {vehicleCount(trip.runIds.length)}
        </span>
        <span>
          <FileTextOutlined /> {uniqueShipmentCount(trip.shipmentCount)}
        </span>
        {count > 0 && (
          <Typography.Text type="secondary">
            <LinkOutlined /> {count} {plural === 'one' ? 'общая' : plural === 'few' ? 'общие' : 'общих'}
          </Typography.Text>
        )}
      </Space>
    </Button>
  );
}

export function TripCell({ trip, folded, toggle }: { trip?: WorkspaceTrip; folded: boolean; toggle(): void }) {
  const state = useWorkspaceTable();
  if (!trip) return <Typography.Text type="secondary">—</Typography.Text>;
  const title = trip.number ? 'Процесс №' + trip.number : 'Процесс';
  const visible = state.groups.find((group) => trip.runIds.includes(group.id));
  return (
    <>
      <button
        type="button"
        className="lc-process-overview"
        aria-label={'Краткая информация · ' + title}
        onClick={(event) => {
          event.stopPropagation();
          state.selectRun(visible?.id);
        }}
      />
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
        <Button
          type="link"
          size="small"
          onClick={(event) => {
            event.stopPropagation();
            return openWorkspaceRun(state.table, trip.runIds[0]);
          }}
        >
          {title}
        </Button>
      </div>
      {!folded && (
        <>
          <div>{vehicleCount(trip.runIds.length)}</div>
          <div>{uniqueShipmentCount(trip.shipmentCount)}</div>
        </>
      )}
    </>
  );
}
