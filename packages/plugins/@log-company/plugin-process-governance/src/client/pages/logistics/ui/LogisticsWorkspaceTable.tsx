/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { DeleteOutlined, EditOutlined, LinkOutlined, SettingOutlined } from '@ant-design/icons';
import { Button, Space, Table, Tag, Tooltip, type TableColumnsType } from 'antd';
import React, { useMemo } from 'react';
import {
  LOGISTICS_STATUS_COLORS,
  LOGISTICS_STATUS_LABELS,
  SHIPMENT_CUSTOMS_FIELD_LABELS,
  type LogisticsStatus,
} from '../../../../shared/logistics';
import type { LogisticsWorkspaceView, LogisticsWorkItem } from '../model/workspace';
import { workspaceColumns, type WorkspaceColumn } from '../model/workspaceColumns';

interface LogisticsWorkspaceTableProps {
  items: LogisticsWorkItem[];
  view: LogisticsWorkspaceView;
  canEditRun: (runId: string) => boolean;
  canDeleteRun: (runId: string) => boolean;
  canEditShipment: (shipmentId: string) => boolean;
  onEditRun: (item: LogisticsWorkItem) => void;
  onManageRunShipments: (item: LogisticsWorkItem) => void;
  onDeleteRun: (item: LogisticsWorkItem) => void;
  onEditShipment: (item: LogisticsWorkItem) => void;
}

function formatDate(value: string | null | undefined): string {
  if (!value) {
    return '—';
  }
  return new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short' }).format(new Date(value));
}

function formatAmount(value: number | null): string {
  return value === null ? '—' : new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 }).format(value);
}

function formatBoolean(value: boolean): string {
  return value ? 'Да' : '—';
}

function referenceNames(items: Array<{ label: string }>): string {
  return items.map((item) => item.label).join(', ') || '—';
}

function shipmentValue(item: LogisticsWorkItem, value: string | number | null | undefined): string | number {
  return item.shipment ? value ?? '—' : '—';
}

const columnDefinitions: Record<WorkspaceColumn, TableColumnsType<LogisticsWorkItem>[number]> = {
  runNumber: { title: '№ ТС в CRM', width: 100, render: (_, item) => item.run.runNumber },
  registrationNumber: {
    title: 'Транспортное средство',
    width: 145,
    render: (_, item) => item.run.registrationNumber || '—',
  },
  createdAt: { title: 'Создан', width: 120, render: (_, item) => formatDate(item.run.createdAt) },
  departureCity: {
    title: 'Город отправления',
    width: 180,
    render: (_, item) => item.run.departureCity?.label || '—',
  },
  managers: {
    title: 'Менеджеры',
    width: 190,
    render: (_, item) => referenceNames([...(item.run.manager ? [item.run.manager] : []), ...item.run.managers]),
  },
  declarants: {
    title: 'Декларанты',
    width: 190,
    render: (_, item) => referenceNames([...(item.run.declarant ? [item.run.declarant] : []), ...item.run.declarants]),
  },
  parentRuns: {
    title: 'Исходное ТС для реэкспорта',
    width: 180,
    render: (_, item) => referenceNames(item.run.parentRuns),
  },
  shipmentNumber: {
    title: '№ поставки',
    width: 120,
    render: (_, item) => (item.shipment ? item.shipment.shipmentNumber : <Tag color="warning">Нет поставки</Tag>),
  },
  chineseClient: {
    title: 'Китайские клиенты',
    width: 190,
    render: (_, item) => item.shipment?.chineseClients.map((client) => client.label).join(', ') || '—',
  },
  company: {
    title: 'Наша компания',
    width: 180,
    render: (_, item) => item.shipment?.company?.label || '—',
  },
  status: {
    title: 'Статус',
    width: 180,
    render: (_, item) =>
      item.shipment ? (
        <Tag color={LOGISTICS_STATUS_COLORS[item.shipment.status as LogisticsStatus]}>
          {LOGISTICS_STATUS_LABELS[item.shipment.status as LogisticsStatus] || item.shipment.status}
        </Tag>
      ) : (
        '—'
      ),
  },
  invoiceNumber: {
    title: 'Номер инвойса',
    width: 160,
    render: (_, item) => shipmentValue(item, item.shipment?.invoiceNumber),
  },
  invoiceValue: {
    title: 'Стоимость инвойса',
    width: 160,
    align: 'right',
    render: (_, item) => (item.shipment ? formatAmount(item.shipment.invoiceValue) : '—'),
  },
  contract: {
    title: 'Контракт',
    width: 160,
    render: (_, item) => item.shipment?.contract?.label || '—',
  },
  customsScheme: {
    title: 'Таможенная схема',
    width: 150,
    render: (_, item) => shipmentValue(item, item.shipment?.customsScheme),
  },
  customsWarehouse: {
    title: 'СВХ',
    width: 160,
    render: (_, item) => item.shipment?.customsWarehouse?.label || '—',
  },
  customsWarehouseStorageDate: {
    title: 'Дата СВХ',
    width: 130,
    render: (_, item) => (item.shipment ? formatDate(item.shipment.customsWarehouseStorageDate) : '—'),
  },
  declarationNumber: {
    title: 'Номер ДТ',
    width: 160,
    render: (_, item) => shipmentValue(item, item.shipment?.declarationNumber),
  },
  applicationNumber: {
    title: 'Номер заявления',
    width: 160,
    render: (_, item) => shipmentValue(item, item.shipment?.applicationNumber),
  },
  documentsInBadis: {
    title: 'Документы в БАДИС',
    width: 150,
    render: (_, item) => (item.shipment ? formatBoolean(item.shipment.documentsInBadis) : '—'),
  },
  customsPaymentsAmount: {
    title: 'Таможенные платежи',
    width: 170,
    align: 'right',
    render: (_, item) => (item.shipment ? formatAmount(item.shipment.customsPaymentsAmount) : '—'),
  },
  ecoFee: {
    title: 'Экосбор',
    width: 130,
    align: 'right',
    render: (_, item) => (item.shipment ? formatAmount(item.shipment.ecoFee) : '—'),
  },
  ktcAmount: {
    title: SHIPMENT_CUSTOMS_FIELD_LABELS.ktc_amount,
    width: 130,
    align: 'right',
    render: (_, item) => (item.shipment ? formatAmount(item.shipment.ktcAmount) : '—'),
  },
  ntmCertificateGoods: {
    title: 'сертификат',
    width: 190,
    ellipsis: true,
    render: (_, item) => shipmentValue(item, item.shipment?.ntmCertificateGoods),
  },
  ntmSkkGoods: {
    title: 'СКК',
    width: 190,
    ellipsis: true,
    render: (_, item) => shipmentValue(item, item.shipment?.ntmSkkGoods),
  },
  ntmKfkGoods: {
    title: 'КФК',
    width: 190,
    ellipsis: true,
    render: (_, item) => shipmentValue(item, item.shipment?.ntmKfkGoods),
  },
  ntmHonestSignGoods: {
    title: 'Честный знак',
    width: 190,
    ellipsis: true,
    render: (_, item) => shipmentValue(item, item.shipment?.ntmHonestSignGoods),
  },
  ntmExportDeclarationRequired: {
    title: 'Экспортная ДТ',
    width: 170,
    render: (_, item) => (item.shipment ? formatBoolean(item.shipment.ntmExportDeclarationRequired) : '—'),
  },
  ntmHonestSignSum: {
    title: 'Сумма Честного знака',
    width: 180,
    align: 'right',
    render: (_, item) => (item.shipment ? formatAmount(item.shipment.ntmHonestSignSum) : '—'),
  },
  goodsCount: {
    title: 'Количество товаров',
    width: 170,
    align: 'right',
    render: (_, item) => shipmentValue(item, item.shipment?.goodsCount),
  },
  enteredIn1c: {
    title: 'Внесено в 1С',
    width: 140,
    render: (_, item) => (item.shipment ? formatBoolean(item.shipment.enteredIn1c) : '—'),
  },
  sentToClient: {
    title: 'Отправлено клиенту',
    width: 170,
    render: (_, item) => (item.shipment ? formatBoolean(item.shipment.sentToClient) : '—'),
  },
  additionalCheckResponseDeadline: {
    title: SHIPMENT_CUSTOMS_FIELD_LABELS.additional_check_response_deadline,
    width: 250,
    render: (_, item) => (item.shipment ? formatDate(item.shipment.additionalCheckResponseDeadline) : '—'),
  },
  additionalCheckResponseDeadline60Days: {
    title: SHIPMENT_CUSTOMS_FIELD_LABELS.additional_check_response_deadline_60_days,
    width: 250,
    render: (_, item) => (item.shipment ? formatDate(item.shipment.additionalCheckResponseDeadline60Days) : '—'),
  },
  actualControl: {
    title: 'Фактический контроль',
    width: 170,
    render: (_, item) => (item.shipment ? formatBoolean(item.shipment.actualControl) : '—'),
  },
  anosovDistributed: {
    title: 'Распределено Аносовым',
    width: 190,
    render: (_, item) => (item.shipment ? formatBoolean(item.shipment.anosovDistributed) : '—'),
  },
  managerComment: {
    title: 'Комментарий менеджера',
    width: 250,
    ellipsis: true,
    render: (_, item) => shipmentValue(item, item.shipment?.managerComment),
  },
};

export function LogisticsWorkspaceTable({
  items,
  view,
  canEditRun,
  canDeleteRun,
  canEditShipment,
  onEditRun,
  onManageRunShipments,
  onDeleteRun,
  onEditShipment,
}: LogisticsWorkspaceTableProps) {
  const columns = useMemo<TableColumnsType<LogisticsWorkItem>>(() => {
    const selected = workspaceColumns(view);
    const runColumns = selected.run.map((key) => ({ ...columnDefinitions[key] }));
    const shipmentColumns = selected.shipment.map((key) => ({ ...columnDefinitions[key] }));

    return [
      { title: 'Транспортное средство', children: runColumns },
      { title: 'Поставка', children: shipmentColumns },
      {
        title: 'Действия',
        key: 'actions',
        fixed: 'right',
        width: 132,
        render: (_, item) => (
          <Space size={0}>
            <Tooltip title="Редактировать поставку">
              <Button
                type="text"
                icon={<EditOutlined />}
                aria-label="Редактировать поставку"
                disabled={!item.shipment || !canEditShipment(item.shipment.id)}
                onClick={() => onEditShipment(item)}
              />
            </Tooltip>
            <Tooltip title="Настроить ТС и связи с поставками">
              <Button
                type="text"
                icon={<LinkOutlined />}
                aria-label="Настроить ТС и связи с поставками"
                disabled={!canEditRun(item.run.id)}
                onClick={() => onManageRunShipments(item)}
              />
            </Tooltip>
            <Tooltip title="Редактировать ТС">
              <Button
                type="text"
                icon={<SettingOutlined />}
                aria-label="Редактировать ТС"
                disabled={!canEditRun(item.run.id)}
                onClick={() => onEditRun(item)}
              />
            </Tooltip>
            {canDeleteRun(item.run.id) ? (
              <Tooltip title="Удалить ТС">
                <Button
                  type="text"
                  danger
                  icon={<DeleteOutlined />}
                  aria-label="Удалить ТС"
                  onClick={() => onDeleteRun(item)}
                />
              </Tooltip>
            ) : null}
          </Space>
        ),
      },
    ];
  }, [canDeleteRun, canEditRun, canEditShipment, onDeleteRun, onEditRun, onEditShipment, onManageRunShipments, view]);

  return (
    <Table
      rowKey="id"
      columns={columns}
      dataSource={items}
      pagination={{ pageSize: 25, showSizeChanger: true, showTotal: (total) => `Всего: ${total}` }}
      scroll={{ x: 1700 }}
      onRow={(item) => ({
        onDoubleClick: () => {
          if (item.shipment && canEditShipment(item.shipment.id)) {
            onEditShipment(item);
          }
        },
      })}
    />
  );
}
