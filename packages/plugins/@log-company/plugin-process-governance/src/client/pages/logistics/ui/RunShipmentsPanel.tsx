/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { EditOutlined, LinkOutlined, PlusOutlined, StopOutlined } from '@ant-design/icons';
import { Alert, App, Button, Empty, Flex, Select, Space, Spin, Table, Tag, type TableColumnsType } from 'antd';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { LOGISTICS_STATUS_COLORS, LOGISTICS_STATUS_LABELS, type LogisticsStatus } from '../../../../shared/logistics';
import { apiErrorMessage } from '../api/apiResponse';
import type { LogisticsService } from '../api/LogisticsService';
import { ShipmentFormModal } from './ShipmentFormModal';
import type { LogisticsReferenceData, ShipmentRecord } from '../model/types';

interface RunShipmentsPanelProps {
  runId: string;
  referenceData: LogisticsReferenceData;
  service: LogisticsService;
  canManageLinks: boolean;
  canCreateShipment: boolean;
  canUpdateShipment: (shipmentId: string) => boolean;
  onChanged: () => Promise<void>;
}

const shipmentColumns: TableColumnsType<ShipmentRecord> = [
  { title: 'Номер поставки', dataIndex: 'shipmentNumber', width: 110, render: (value: number) => `№${value}` },
  {
    title: 'Статус',
    dataIndex: 'status',
    width: 180,
    render: (value: LogisticsStatus) => (
      <Tag color={LOGISTICS_STATUS_COLORS[value]}>{LOGISTICS_STATUS_LABELS[value] || value}</Tag>
    ),
  },
  {
    title: 'Китайские клиенты',
    dataIndex: 'chineseClients',
    render: (value: ShipmentRecord['chineseClients']) => value.map((client) => client.label).join(', ') || '—',
  },
  {
    title: 'Наша компания',
    dataIndex: 'company',
    render: (value: ShipmentRecord['company']) => value?.label || '—',
  },
  {
    title: 'Номер декларации',
    dataIndex: 'declarationNumber',
    render: (value: string) => (value ? <Tag>{value}</Tag> : '—'),
  },
];

export function RunShipmentsPanel(props: RunShipmentsPanelProps) {
  return <RunShipmentLinks key={props.runId} {...props} />;
}

function RunShipmentLinks({
  runId,
  referenceData,
  service,
  canManageLinks,
  canCreateShipment,
  canUpdateShipment,
  onChanged,
}: RunShipmentsPanelProps) {
  const { message, modal } = App.useApp();
  const canCreate = canCreateShipment && canManageLinks;
  const active = useRef<{ canManageLinks: boolean }>();
  const loadRevision = useRef(0);
  const confirmation = useRef<ReturnType<typeof modal.confirm>>();
  const [items, setItems] = useState<ShipmentRecord[]>([]);
  const [available, setAvailable] = useState<ShipmentRecord[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [editing, setEditing] = useState<ShipmentRecord | null>(null);
  const [creating, setCreating] = useState(false);
  const [loading, setLoading] = useState(true);
  const [mutating, setMutating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (): Promise<void> => {
    const revision = ++loadRevision.current;
    const isCurrent = () => active.current && revision === loadRevision.current;
    setLoading(true);
    setError(null);
    try {
      const [linked, all] = await Promise.all([
        service.getRunShipments(runId),
        active.current?.canManageLinks ? service.getAvailableShipments() : [],
      ]);
      if (!isCurrent()) return;
      setItems(linked);
      const linkedIds = new Set(linked.map((item) => item.id));
      setAvailable(all.filter((item) => !linkedIds.has(item.id)));
    } catch (reason) {
      if (isCurrent()) setError(apiErrorMessage(reason, 'Не удалось загрузить поставки'));
    } finally {
      if (isCurrent()) setLoading(false);
    }
  }, [runId, service]);

  useEffect(() => {
    active.current = { canManageLinks };
    if (!canManageLinks) {
      setSelectedIds([]);
      setAvailable([]);
    }
    load();
    return () => {
      active.current = undefined;
      confirmation.current?.destroy();
    };
  }, [load, canManageLinks]);

  const refresh = async (): Promise<void> => {
    try {
      await Promise.all([load(), onChanged()]);
    } catch (reason) {
      if (active.current)
        setError(apiErrorMessage(reason, 'Изменения сохранены, но не удалось обновить рабочий список'));
    }
  };

  const attach = async (created?: ShipmentRecord): Promise<void> => {
    const ids = created ? [created.id] : selectedIds;
    if (!active.current || mutating || !ids.length) return;
    if (!active.current.canManageLinks) {
      if (created) setError(`Поставка №${created.shipmentNumber} создана, но для привязки к ТС недостаточно прав.`);
      return;
    }
    if (created && !created.id) {
      setError(
        'Поставка создана, но сервер не вернул её идентификатор. Обновите список и выберите поставку для привязки.',
      );
      return;
    }
    setMutating(true);
    try {
      await service.attachShipments(runId, ids);
      if (!active.current) return;
      if (!created) setSelectedIds([]);
      message.success(created ? 'Поставка создана и добавлена к ТС' : 'Поставки добавлены к ТС');
      await refresh();
    } catch (reason) {
      if (!active.current) return;
      const detail = apiErrorMessage(reason, 'Не удалось добавить поставку к ТС.');
      if (created && active.current.canManageLinks) {
        setAvailable((previous) => [created, ...previous.filter((item) => item.id !== created.id)]);
        setSelectedIds([created.id]);
        setError(`Поставка №${created.shipmentNumber} создана. Для повторной привязки нажмите «Добавить». ${detail}`);
      } else {
        message.error(detail);
      }
    } finally {
      if (active.current) setMutating(false);
    }
  };

  function detach(shipment: ShipmentRecord) {
    confirmation.current = modal.confirm({
      title: `Убрать поставку №${shipment.shipmentNumber} из этого ТС?`,
      okText: 'Убрать из ТС',
      cancelText: 'Отмена',
      async onOk() {
        if (!active.current?.canManageLinks) return;
        await service.detachShipment(runId, shipment.id);
        if (!active.current) return;
        message.success('Поставка убрана из ТС');
        await refresh();
      },
    });
  }

  function closeForm() {
    setCreating(false);
    setEditing(null);
  }

  const shipmentSaved = async (created: ShipmentRecord | null): Promise<void> => {
    closeForm();
    if (created) return attach(created);
    message.success('Поставка обновлена');
    await refresh();
  };

  const columns: TableColumnsType<ShipmentRecord> = [
    ...shipmentColumns,
    {
      title: 'Действия',
      key: 'actions',
      fixed: 'right',
      width: 120,
      render: (_, record) => (
        <Space>
          <Button
            type="text"
            icon={<EditOutlined />}
            aria-label="Редактировать"
            disabled={mutating || !canUpdateShipment(record.id)}
            onClick={() => setEditing(record)}
          />
          {canManageLinks ? (
            <Button
              type="text"
              danger
              icon={<StopOutlined />}
              aria-label="Убрать из ТС"
              disabled={mutating}
              onClick={() => detach(record)}
            />
          ) : null}
        </Space>
      ),
    },
  ];

  if (loading && items.length === 0) {
    return <Spin />;
  }

  return (
    <div>
      {error ? <Alert type="error" showIcon message={error} className="lc-logistics-panel-alert" /> : null}
      <Flex gap="small" wrap="wrap" className="lc-logistics-panel-toolbar">
        <Select
          mode="multiple"
          allowClear
          showSearch
          optionFilterProp="label"
          value={selectedIds}
          onChange={setSelectedIds}
          options={available.map((item) => ({
            value: item.id,
            label: `№${item.shipmentNumber}`,
          }))}
          placeholder="Выберите существующие поставки"
          disabled={!canManageLinks || mutating}
          style={{ minWidth: 320, flex: 1 }}
        />
        <Button
          icon={<LinkOutlined />}
          loading={mutating}
          disabled={!canManageLinks || mutating || selectedIds.length === 0}
          onClick={() => attach()}
        >
          Добавить
        </Button>
        {canCreate ? (
          <Button type="primary" icon={<PlusOutlined />} disabled={mutating} onClick={() => setCreating(true)}>
            Создать поставку
          </Button>
        ) : null}
      </Flex>
      {items.length === 0 ? (
        <Empty description="К ТС ещё не добавлены поставки" />
      ) : (
        <Table rowKey="id" size="small" columns={columns} dataSource={items} pagination={false} scroll={{ x: 900 }} />
      )}
      <ShipmentFormModal
        open={creating || Boolean(editing)}
        shipment={editing}
        referenceData={referenceData}
        service={service}
        canSave={editing ? canUpdateShipment(editing.id) : canCreate}
        onClose={closeForm}
        onSaved={shipmentSaved}
      />
    </div>
  );
}
