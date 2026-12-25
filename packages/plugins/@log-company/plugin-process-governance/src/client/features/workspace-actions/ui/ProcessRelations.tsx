/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import {
  CheckOutlined,
  InboxOutlined,
  LinkOutlined,
  LeftOutlined,
  RightOutlined,
  FileTextOutlined,
} from '@ant-design/icons';
import { Button, Flex, Spin, Tag, Typography, theme } from 'antd';
import React, { useEffect, useState } from 'react';
import './ProcessRelations.css';
import type { WorkspaceRow, WorkspaceTrip } from '../../../../shared/workspace';
import type { WorkspaceViewHost } from '../../../shared/lib';
import {
  transportIcon,
  useShipmentNavigation,
  useWorkspaceCargo,
  WorkspaceCargoProvider,
  type ShipmentNavigation,
  type WorkspaceCargoOrder,
} from '../../../shared/ui';
import { processRelations } from '../model/processRelations';

interface RelationsProps {
  host: WorkspaceViewHost;
  active: string;
  saving: boolean;
  data?: { trip: WorkspaceTrip; rows: WorkspaceRow[] };
}

export function ProcessRelations({ host, data, active, saving, children }: React.PropsWithChildren<RelationsProps>) {
  const navigation = useShipmentNavigation();
  if (!navigation) return <>{children}</>;
  const graph = navigation.graph ? processRelations(navigation, data?.trip, data?.rows ?? [], active) : undefined;
  const shipmentIds = graph ? [...graph.details.keys()] : [...navigation.tabs.values()].flatMap(({ ids }) => [...ids]);
  return (
    <WorkspaceCargoProvider
      inline
      host={host}
      shipmentIds={shipmentIds}
      cards={graph?.details}
      cardNumbers={data?.trip.cardNumbers}
    >
      <ProcessContent graph={graph} navigation={navigation} active={active} saving={saving}>
        {children}
      </ProcessContent>
    </WorkspaceCargoProvider>
  );
}

function ProcessContent({
  children,
  graph,
  navigation,
  active,
  saving,
}: React.PropsWithChildren<Omit<PanelProps, 'graph'> & { graph?: PanelProps['graph'] }>) {
  const cargo = useWorkspaceCargo();
  const { token } = theme.useToken();
  const enabled = graph && graph.vehicles.length > 0;
  return (
    <>
      {enabled && (
        <RelationsPanel
          graph={graph}
          navigation={navigation}
          active={active}
          saving={saving || Boolean(cargo?.saving)}
        />
      )}
      {cargo?.creation}
      <div
        hidden={Boolean(cargo?.activeOrderId)}
        className={enabled ? 'lc-editor-surface lc-process-forms' : undefined}
        style={
          {
            '--lc-panel': token.colorBgContainer,
            '--lc-stroke': token.colorBorderSecondary,
            '--lc-radius': token.borderRadiusLG + 'px',
            '--lc-accent': token.colorPrimaryText,
            '--lc-section-gap': token.margin + 'px',
          } as React.CSSProperties
        }
      >
        {children}
      </div>
      {cargo?.editor}
    </>
  );
}

interface Edge {
  from: number;
  to: number;
  active: boolean;
}

function Connections({ left, right, edges }: { left: number; right: number; edges: Edge[] }) {
  const { token } = theme.useToken();
  return (
    <div style={{ position: 'relative' }}>
      <svg
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        aria-hidden="true"
        style={{ position: 'absolute', width: '100%', height: '100%', inset: 0, pointerEvents: 'none' }}
      >
        {[...edges]
          .sort((a, b) => Number(a.active) - Number(b.active))
          .map((edge) => {
            const start = ((edge.from + 0.5) * 100) / left;
            const end = ((edge.to + 0.5) * 100) / right;
            return (
              <path
                key={edge.from + ':' + edge.to}
                d={`M0 ${start} C50 ${start} 50 ${end} 100 ${end}`}
                fill="none"
                vectorEffect="non-scaling-stroke"
                strokeWidth={edge.active ? 2 : 1}
                stroke={edge.active ? token.colorPrimary : token.colorBorder}
              />
            );
          })}
      </svg>
    </div>
  );
}

function NodeList({ children, label }: React.PropsWithChildren<{ label?: string }>) {
  function navigate(event: React.KeyboardEvent<HTMLDivElement>) {
    const keys = ['ArrowDown', 'ArrowUp', 'Home', 'End'];
    if (!keys.includes(event.key)) return;
    const nodes = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button.lc-process-node:enabled'));
    const index = nodes.indexOf(event.target as HTMLButtonElement);
    if (index < 0) return;
    event.preventDefault();
    const next =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? nodes.length - 1
          : (index + (event.key === 'ArrowDown' ? 1 : -1) + nodes.length) % nodes.length;
    nodes[next].focus();
    nodes[next].click();
  }
  return (
    <div
      role={label ? 'group' : undefined}
      aria-label={label}
      onKeyDown={label ? navigate : undefined}
      style={{ display: 'grid', gridAutoRows: '1fr', minWidth: 0 }}
    >
      {React.Children.map(children, (child) => (
        <div style={{ display: 'grid', alignContent: 'center', minWidth: 0, paddingBlock: 4 }}>{child}</div>
      ))}
    </div>
  );
}

interface PanelProps {
  graph: ReturnType<typeof processRelations>;
  navigation: ShipmentNavigation;
  active: string;
  saving: boolean;
}

function RelationsPanel({ graph, navigation, active, saving }: PanelProps) {
  const { token } = theme.useToken();
  const cargo = useWorkspaceCargo();
  const { cards, vehicles, selected } = graph;
  function ordersFor(card: (typeof cards)[number]): readonly WorkspaceCargoOrder[] {
    if (!cargo) return [];
    const stored = card.shipmentId ? cargo.byShipment.get(card.shipmentId) ?? [] : [];
    return card.pendingCargo?.length ? [...stored, ...card.pendingCargo] : stored;
  }
  const orders = cards.flatMap((card, index) => ordersFor(card).map((order) => ({ order, card, index })));
  const positions = new Map(vehicles.map(({ key, label }, from) => [key, { from, label }]));
  const edges = cards.flatMap(({ owners, nodeId }, to) =>
    owners.flatMap((id) => {
      const position = positions.get(id);
      return position ? [{ from: position.from, to, active: nodeId === selected }] : [];
    }),
  );
  const pageSize = 4;
  const [page, setPage] = useState(0);
  const target = orders.findIndex(({ card, order }) =>
    cargo?.activeOrderId ? order.id === cargo.activeOrderId : card.nodeId === selected,
  );
  const targetPage = Math.max(0, Math.floor(target / pageSize));
  useEffect(() => {
    setPage(targetPage);
  }, [targetPage, selected, cargo?.activeOrderId]);
  const start = Math.min(page * pageSize, Math.max(0, Math.floor((orders.length - 1) / pageSize) * pageSize));
  const visible = orders.slice(start, start + pageSize);
  const layout = cargo
    ? 'minmax(0,.92fr) 5% minmax(0,1.09fr) 5% minmax(0,1.48fr)'
    : 'minmax(0,.92fr) 5% minmax(0,1.09fr)';
  function node(chosen: boolean, related: boolean): React.CSSProperties {
    return {
      color: chosen ? token.colorPrimaryText : token.colorText,
      background: chosen ? token.colorPrimaryBg : token.colorBgContainer,
      borderColor: chosen ? token.colorPrimary : related ? token.colorPrimaryBorder : token.colorBorder,
    };
  }
  function ownerOf(card: (typeof cards)[number]) {
    const ready = card.owners.filter((key) => navigation.tabs.has(key));
    return ready.includes(active) ? active : ready[0];
  }
  function chooseVehicle(key: string) {
    if (saving) return;
    cargo?.close?.();
    navigation.selectVehicle(key);
  }
  function selectCard(card: (typeof cards)[number], order?: string) {
    const owner = ownerOf(card);
    if (!owner || saving) return;
    navigation.tabs.get(owner)?.select(card.key);
    navigation.selectVehicle(owner);
    if (order) cargo?.open(order);
    else cargo?.close?.();
  }
  function heading(label: string, count: number) {
    return (
      <Flex align="center" gap="small">
        <strong>{label}</strong>
        <Typography.Text type="secondary">{count}</Typography.Text>
      </Flex>
    );
  }
  return (
    <section
      aria-label="Связи процесса"
      className="lc-editor-surface lc-process-relations"
      style={{
        marginBottom: token.margin,
        overflow: 'auto',
        maxHeight: 'min(45vh,440px)',
        borderRadius: token.borderRadiusLG,
        border: '1px solid ' + token.colorBorderSecondary,
        background: token.colorBgContainer,
      }}
    >
      <div style={{ display: 'grid', gridTemplateColumns: layout, rowGap: token.marginXXS }}>
        {heading('ТС', vehicles.length)}
        <span />
        {heading('Карточки ДТ', cards.length)}
        {cargo && (
          <>
            <span />
            {heading('Заказы карго', orders.length)}
          </>
        )}
        <NodeList label="Транспортные средства">
          {vehicles.map((vehicle) => (
            <div key={vehicle.key} style={{ minWidth: 0 }}>
              <Button
                className="lc-process-node"
                aria-pressed={vehicle.key === active}
                aria-label={vehicle.label}
                style={node(
                  vehicle.key === active,
                  cards.some((card) => card.nodeId === selected && card.owners.includes(vehicle.key)),
                )}
                onClick={() => chooseVehicle(vehicle.key)}
                disabled={saving}
              >
                {vehicle.type && transportIcon(vehicle.type)}
                <span className="lc-node-label">
                  <strong>{vehicle.label}</strong>
                  {vehicle.city && <small style={{ color: token.colorTextSecondary }}>{vehicle.city}</small>}
                </span>
                {vehicle.key === active && <CheckOutlined />}
              </Button>
              {vehicle.sources.map((source) => (
                <Button
                  type="link"
                  size="small"
                  key={source.id}
                  disabled={saving}
                  aria-label={'Реэкспорт из ' + source.label + ' в ' + vehicle.label}
                  style={{ whiteSpace: 'normal', height: 'auto', maxWidth: '100%', overflowWrap: 'anywhere' }}
                  onClick={() => chooseVehicle(source.id)}
                >
                  ↳ Реэкспорт из {source.label}
                </Button>
              ))}
            </div>
          ))}
        </NodeList>
        <Connections left={vehicles.length} right={cards.length} edges={edges} />
        <NodeList label={cards.length ? 'Карточки ДТ' : undefined}>
          {cards.length ? (
            cards.map((card) => {
              const count = ordersFor(card).length;
              const owners = card.owners.map((id) => positions.get(id)?.label).join(', ');
              const summary = [
                card.invoice && !card.label.includes(card.invoice) ? card.invoice : !card.invoice ? 'Без инвойса' : '',
                card.owners.length > 1 ? 'Общая' : '',
                count ? 'Заказы карго · ' + count : '',
              ]
                .filter(Boolean)
                .join(' · ');
              return (
                <Button
                  key={card.nodeId}
                  aria-pressed={card.nodeId === selected}
                  aria-label={card.label}
                  title={card.label + ' · ТС ' + owners}
                  className="lc-process-node"
                  style={node(card.nodeId === selected, card.owners.includes(active))}
                  disabled={saving || !ownerOf(card)}
                  onClick={() => selectCard(card)}
                >
                  <FileTextOutlined />
                  <span className="lc-node-label">
                    <strong>
                      {card.label} {card.owners.length > 1 && <LinkOutlined />}
                    </strong>
                    {summary && <small style={{ color: token.colorTextSecondary }}>{summary}</small>}
                  </span>
                  {card.nodeId === selected && <CheckOutlined />}
                </Button>
              );
            })
          ) : (
            <Typography.Text type="secondary">Карточек ДТ пока нет</Typography.Text>
          )}
        </NodeList>
        {cargo && (
          <>
            <Connections
              left={cards.length}
              right={visible.length}
              edges={visible.map(({ card, order, index }, to) => ({
                from: index,
                to,
                active: cargo.activeOrderId ? order.id === cargo.activeOrderId : card.nodeId === selected,
              }))}
            />
            <NodeList>
              {visible.length ? (
                visible.map(({ card, order }) => (
                  <Button
                    className="lc-process-node"
                    key={card.nodeId + ':' + order.id}
                    style={node(order.id === cargo.activeOrderId, card.nodeId === selected)}
                    disabled={saving || !ownerOf(card)}
                    aria-pressed={order.id === cargo.activeOrderId}
                    aria-label={order.label + ' · ' + card.label}
                    onClick={() => selectCard(card, card.pendingCargo?.includes(order) ? undefined : order.id)}
                  >
                    <InboxOutlined />
                    <strong className="lc-node-label">{order.label}</strong>
                    {order.status && (
                      <Tag color={order.statusColor} style={{ marginInlineEnd: 0 }}>
                        {order.status}
                      </Tag>
                    )}
                    {order.id === cargo.activeOrderId ? <CheckOutlined /> : <RightOutlined />}
                  </Button>
                ))
              ) : cargo.loading ? (
                <Spin size="small" />
              ) : cargo.retry ? (
                <Button onClick={cargo.retry}>Повторить загрузку заказов</Button>
              ) : (
                <Typography.Text type="secondary">Заказов пока нет</Typography.Text>
              )}
            </NodeList>
          </>
        )}
      </div>
      {orders.length > pageSize && (
        <Flex gap="small" align="center" justify="end">
          <Typography.Text type="secondary">
            {start + 1}–{start + visible.length} из {orders.length}
          </Typography.Text>
          <Button
            size="small"
            icon={<LeftOutlined />}
            aria-label="Предыдущие заказы"
            disabled={!start}
            onClick={() => setPage(start / pageSize - 1)}
          />
          <Button
            size="small"
            icon={<RightOutlined />}
            aria-label="Следующие заказы"
            disabled={start + pageSize >= orders.length}
            onClick={() => setPage(start / pageSize + 1)}
          />
        </Flex>
      )}
    </section>
  );
}
