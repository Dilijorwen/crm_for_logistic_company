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
import { Button, List, Popover, Tag, Tooltip, Typography, theme } from 'antd';
import React, { useRef } from 'react';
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

function PeerLink({ peers, shipmentId, host, runId }: BadgeProps & { peers: WorkspaceRunLink[] }) {
  const ref = useRef<HTMLButtonElement>(null);
  const label = peers.map((peer) => peer.registration_number || 'ТС').join(', ');
  function show(run: WorkspaceRunLink) {
    const target = peerRow(ref.current, run.id + ':' + shipmentId);
    if (target) {
      target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      return;
    }
    const context = host.context.selectWorkspaceRun
      ? host.context
      : host.flowEngine.getModel('lcwsgroupedtable', true)?.context;
    context?.selectWorkspaceRun?.(runId, run.id);
  }
  const button = (
    <Button
      ref={ref}
      type="link"
      aria-label={'Ещё в ' + label}
      size="small"
      icon={<LinkOutlined aria-hidden />}
      onClick={(event) => {
        event.stopPropagation();
        if (peers.length === 1) show(peers[0]);
      }}
    />
  );
  if (peers.length === 1) return <Tooltip title={'Общая карточка ДТ · ' + label}>{button}</Tooltip>;
  return (
    <Popover
      trigger="click"
      title="Общая карточка ДТ"
      content={
        <List
          size="small"
          dataSource={peers}
          renderItem={(peer) => (
            <List.Item>
              <Button
                type="link"
                onClick={(event) => {
                  event.stopPropagation();
                  show(peer);
                }}
              >
                {peer.registration_number || 'ТС'}
              </Button>
            </List.Item>
          )}
        />
      }
    >
      {button}
    </Popover>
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
    const peers = links.filter((run) => run.id !== runId);
    return peers.length ? <PeerLink peers={peers} host={host} shipmentId={shipmentId} runId={runId} /> : null;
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
                {run.registration_number || 'ТС'}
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
