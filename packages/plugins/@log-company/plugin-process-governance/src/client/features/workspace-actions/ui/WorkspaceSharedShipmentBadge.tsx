/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { LinkOutlined } from '@ant-design/icons';
import { observer } from '@nocobase/flow-engine';
import { Button, List, Popover, Space, Tag, Tooltip, Typography, theme } from 'antd';
import React, { useLayoutEffect, useRef, useState } from 'react';
import type { WorkspaceRunLink } from '../../../../shared/workspace';
import { vehicleCount, workspaceRecordIds, type WorkspaceViewHost } from '../../../shared/lib';
import { openWorkspaceRun } from '../model/openWorkspaceView';

interface BadgeProps {
  host: WorkspaceViewHost;
  shipmentId: string;
  runId?: string;
}

function peerRow(button: HTMLButtonElement | null, rowKey: string) {
  if (!workspaceRecordIds(rowKey)) return;
  return button?.closest('tbody')?.querySelector<HTMLElement>('tr[data-row-key="' + rowKey + '"]');
}

// Ant Table rewrites className on hover. Count overlapping focus and hover on a separate attribute.
function highlightElement(element: HTMLElement | null | undefined) {
  if (!element) return;
  element.dataset.lcPeer = String(Number(element.dataset.lcPeer ?? 0) + 1);
  return () => {
    const remaining = Number(element.dataset.lcPeer) - 1;
    if (remaining > 0) element.dataset.lcPeer = String(remaining);
    else delete element.dataset.lcPeer;
  };
}

function PeerLink({ run, shipmentId, host, runId }: BadgeProps & { run: WorkspaceRunLink }) {
  const { token } = theme.useToken();
  const ref = useRef<HTMLButtonElement>(null);
  const [highlight, setHighlight] = useState(false);
  const label = run.run_number != null ? 'ТС №' + run.run_number : 'другом ТС';
  const rowKey = run.id + ':' + shipmentId;
  useLayoutEffect(() => {
    if (!highlight) return;
    const source = ref.current?.closest('tr');
    const target = peerRow(ref.current, rowKey);
    const vehicle = target
      ?.closest('tbody')
      ?.querySelector('[data-run-id="' + run.id + '"]')
      ?.closest('td');
    const clearSource = highlightElement(source);
    const clearTarget = highlightElement(target);
    const clearVehicle = highlightElement(vehicle);
    return () => {
      clearSource?.();
      clearTarget?.();
      clearVehicle?.();
    };
  }, [highlight, rowKey, run.id]);
  return (
    <Tooltip title={[label, run.registration_number, run.departure_city_name].filter(Boolean).join(' · ')}>
      <Button
        ref={ref}
        size="small"
        icon={<LinkOutlined aria-hidden />}
        style={{
          fontSize: token.fontSizeSM,
          color: token.colorPrimaryText,
          background: token.colorPrimaryBg,
          borderColor: token.colorPrimaryBorder,
        }}
        onMouseEnter={() => setHighlight(true)}
        onMouseLeave={() => {
          if (document.activeElement !== ref.current) setHighlight(false);
        }}
        onFocus={() => setHighlight(true)}
        onBlur={() => setHighlight(false)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') setHighlight(false);
        }}
        onClick={(event) => {
          event.stopPropagation();
          const target = peerRow(ref.current, rowKey);
          if (!target) {
            // A table filter can hide a linked vehicle. The overview still has the full accessible process.
            const context = host.context.selectWorkspaceRun
              ? host.context
              : host.flowEngine.getModel('lcwsgroupedtable', true)?.context;
            context?.selectWorkspaceRun?.(runId, run.id);
            return;
          }
          setHighlight(true);
          target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        }}
      >
        Ещё в {label}
      </Button>
    </Tooltip>
  );
}

export const WorkspaceSharedShipmentBadge = observer(({ host, shipmentId, runId }: BadgeProps) => {
  const { token } = theme.useToken();
  const workspace = host.flowEngine.getModel('lcwsgroupedtable', true);
  const getLinks = (host.context.getWorkspaceShipmentRuns || workspace?.context.getWorkspaceShipmentRuns) as
    | ((id: string) => WorkspaceRunLink[])
    | undefined;
  const links = typeof getLinks === 'function' ? getLinks(shipmentId) : [];
  if (links.length < 2) return null;
  if (runId) {
    if (!links.some((run) => run.id === runId)) return null;
    return (
      <Space direction="vertical" size={2}>
        {links
          .filter((run) => run.id !== runId)
          .map((run) => (
            <PeerLink key={run.id} run={run} runId={runId} shipmentId={shipmentId} host={host} />
          ))}
      </Space>
    );
  }
  return (
    <Popover
      trigger="click"
      title="Связанные ТС"
      content={
        <List
          size="small"
          dataSource={links}
          renderItem={(run) => (
            <List.Item>
              <Typography.Link
                onClick={(event) => {
                  event.stopPropagation();
                  return openWorkspaceRun(host, run.id, `${run.id}:${shipmentId}`);
                }}
              >
                ТС №{run.run_number ?? '—'} · {run.registration_number || '—'}
                {run.departure_city_name ? <div>{run.departure_city_name}</div> : null}
              </Typography.Link>
            </List.Item>
          )}
        />
      }
    >
      <Tag
        icon={<LinkOutlined />}
        style={{
          cursor: 'pointer',
          color: token.colorPrimaryText,
          background: token.colorPrimaryBg,
          borderColor: token.colorPrimaryBorder,
        }}
        onClick={(event) => event.stopPropagation()}
      >
        {vehicleCount(links.length)}
      </Tag>
    </Popover>
  );
});
