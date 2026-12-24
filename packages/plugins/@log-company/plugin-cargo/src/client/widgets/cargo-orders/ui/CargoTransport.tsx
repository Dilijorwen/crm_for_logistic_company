/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React from 'react';
import { ApartmentOutlined, FileTextOutlined, RightOutlined } from '@ant-design/icons';
import { App, Button, Flex, Skeleton, Typography, theme } from 'antd';
import {
  openWorkspaceRun,
  openWorkspaceShipment,
  ProcessCardSummary,
  transportIcon,
  type WorkspaceViewHost,
} from '@log-company/plugin-process-governance/client';
import { isCargoIdentifier } from '../../../../contracts/cargo';
import type { CargoTransportInfo, Order } from '../../../entities/cargo';

export interface CargoTransportProps {
  host: WorkspaceViewHost;
  order: Pick<Order, 'shipment_id'>;
  transport?: CargoTransportInfo;
  transportLoading?: boolean;
}

function Detail({ icon, children }: React.PropsWithChildren<{ icon: React.ReactNode }>) {
  const { token } = theme.useToken();
  return (
    <Flex align="start" gap="small">
      <Flex
        align="center"
        justify="center"
        aria-hidden
        style={{
          flex: 'none',
          width: token.controlHeight,
          height: token.controlHeight,
          borderRadius: token.borderRadius,
          background: token.colorFillQuaternary,
          color: token.colorTextSecondary,
        }}
      >
        {icon}
      </Flex>
      <div style={{ minWidth: 0, flex: 1, paddingTop: token.paddingXXS }}>{children}</div>
    </Flex>
  );
}

interface TransportSummaryProps {
  inline?: boolean;
  transport: CargoTransportInfo;
  process?: React.ReactNode;
  vehicles?: React.ReactNode;
  onOpen?(): void;
}

export function CargoTransportSummary({ transport, process, vehicles, onOpen, inline = false }: TransportSummaryProps) {
  const first = transport.vehicles[0];
  return (
    <Flex vertical={!inline} wrap={inline} gap="middle">
      {first && (
        <Detail icon={<ApartmentOutlined />}>
          {process ?? (
            <Typography.Text strong>
              {transport.processNumber ? 'Процесс №' + transport.processNumber : 'Процесс'}
            </Typography.Text>
          )}
        </Detail>
      )}
      {first ? (
        <Detail icon={transportIcon(first.transport_type)}>
          <Flex wrap align="baseline" gap="small">
            <Typography.Text strong>ТС</Typography.Text>
            {vehicles ??
              transport.vehicles.map((vehicle) => vehicle.registration_number || 'ТС без номера').join(' · ')}
          </Flex>
        </Detail>
      ) : (
        <Typography.Text type="secondary">Без привязки к ТС</Typography.Text>
      )}
      <Detail icon={<FileTextOutlined />}>
        <ProcessCardSummary
          processCardNumber={transport.processCardNumber}
          chineseClientName={transport.chineseClientName}
          onOpen={onOpen}
        />
      </Detail>
    </Flex>
  );
}

export function CargoTransport({
  host,
  order,
  transport,
  transportLoading,
  details,
}: CargoTransportProps & { details?: boolean }) {
  const { token } = theme.useToken();
  const { message } = App.useApp();
  if (order.shipment_id === null) return <Typography.Text type="secondary">Без карточки ДТ</Typography.Text>;
  if (!isCargoIdentifier(order.shipment_id)) return <Typography.Text type="secondary">—</Typography.Text>;
  if (transportLoading)
    return <Skeleton active title={false} paragraph={{ rows: 2 }} aria-label="Загрузка перевозки" />;
  if (!transport) return <Typography.Text type="secondary">Карточка ДТ недоступна</Typography.Text>;
  const shipmentId = String(order.shipment_id);
  const owner = transport.vehicles[0]?.id;
  const process = transport.processNumber ? 'Процесс №' + transport.processNumber : 'Процесс';
  const card = transport.processCardNumber ? 'Карточка №' + transport.processCardNumber : 'Карточка ДТ';

  async function open(runId?: string, withCard = false) {
    try {
      if (!runId) await openWorkspaceShipment(host, '', shipmentId);
      else if (withCard) await openWorkspaceRun(host, runId, runId + ':' + shipmentId);
      else await openWorkspaceRun(host, runId);
    } catch {
      message.error(withCard ? 'Не удалось открыть карточку ДТ' : 'Не удалось открыть процесс');
    }
  }
  function link(label: string, action: () => Promise<void>, color?: string, icon?: React.ReactNode) {
    return (
      <Button
        type="link"
        size="small"
        icon={icon}
        style={{
          padding: 0,
          gap: token.marginXXS,
          color: details ? undefined : color,
          fontSize: details ? token.fontSize : 'inherit',
          fontWeight: icon && !details ? 400 : 600,
          textDecoration: details ? 'underline' : undefined,
          height: 'auto',
          maxWidth: '100%',
          whiteSpace: 'normal',
          textAlign: 'start',
          overflowWrap: 'anywhere',
        }}
        onClick={(event) => {
          event.stopPropagation();
          return action();
        }}
      >
        {label}
      </Button>
    );
  }
  const processLink = owner && link(process, () => open(owner), token.colorText);
  const vehicles = owner && (
    <Flex wrap align="center" gap="small">
      {transport.vehicles.map((vehicle) => (
        <React.Fragment key={vehicle.id}>
          {link(
            vehicle.registration_number || 'ТС без номера',
            () => open(vehicle.id, true),
            token.colorTextSecondary,
            !details && transportIcon(vehicle.transport_type),
          )}
        </React.Fragment>
      ))}
    </Flex>
  );
  if (details) {
    return (
      <CargoTransportSummary
        transport={transport}
        process={processLink}
        vehicles={vehicles}
        onOpen={() => open(owner, true)}
      />
    );
  }
  return (
    <Flex vertical align="start">
      <Flex align="center" wrap gap={token.marginXXS}>
        {processLink}
        {owner && <RightOutlined aria-hidden style={{ fontSize: '0.7em', color: token.colorTextTertiary }} />}
        {link(card, () => open(owner, true))}
      </Flex>
      {vehicles || <Typography.Text type="secondary">Без привязки к ТС</Typography.Text>}
    </Flex>
  );
}
