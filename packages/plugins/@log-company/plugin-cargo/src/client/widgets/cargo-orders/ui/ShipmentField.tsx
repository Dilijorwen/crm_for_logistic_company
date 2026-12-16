/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React, { useState } from 'react';
import { useAPIClient, useRequest } from '@nocobase/client';
import { Alert, Button, Collapse, Descriptions, Flex, Input, Modal, Space, Spin, Table, Typography, theme } from 'antd';
import { getShipment, Identifier, listShipments, Page, Shipment } from '../../../entities/cargo';

function shipmentVehicles(shipment: Shipment) {
  return (
    shipment.runs
      ?.map((run) =>
        [
          run.run_number != null ? '№' + run.run_number : '',
          run.registration_number_input || run.vehicle?.registration_number,
        ]
          .filter(Boolean)
          .join(' · '),
      )
      .filter(Boolean)
      .join(', ') || '—'
  );
}

function ShipmentPicker({
  initial,
  onSelect,
  onClose,
}: {
  initial?: Identifier;
  onSelect: (id: Identifier) => void;
  onClose: () => void;
}) {
  const api = useAPIClient();
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState(initial == null ? undefined : String(initial));
  const result = useRequest<Page<Shipment>>(() => listShipments(api, query, page), { refreshDeps: [query, page] });
  const rows = result.data?.data ?? [];
  const selection = rows.find((row) => String(row.id) === selected);
  const columns = [
    { title: 'Поставка', dataIndex: 'shipment_number' },
    {
      title: 'Клиенты поставки',
      render: (_: unknown, row: Shipment) => row.chinese_client?.map((item) => item.name).join(', ') || '—',
    },
    { title: 'Инвойс', dataIndex: 'invoice_number' },
    { title: 'ТС', key: 'vehicles', render: (_: unknown, row: Shipment) => shipmentVehicles(row) },
    { title: 'Номер ДТ', dataIndex: 'declaration_number' },
  ];
  return (
    <Modal
      title="Привязать поставку"
      open
      width={860}
      onCancel={onClose}
      okText="Привязать"
      cancelText="Отмена"
      okButtonProps={{ disabled: !selection || result.loading || !!result.error }}
      onOk={() => selection && onSelect(selection.id)}
    >
      <Space direction="vertical" style={{ width: '100%' }}>
        <Input.Search
          aria-label="Поиск поставки"
          placeholder="Номер поставки, инвойс или ДТ"
          allowClear
          onSearch={(term) => {
            setQuery(term);
            setPage(1);
            setSelected(undefined);
          }}
        />
        {result.error ? (
          <Alert
            type="error"
            message="Не удалось загрузить поставки"
            action={<Button onClick={result.refresh}>Повторить</Button>}
          />
        ) : (
          <Table
            size="small"
            scroll={{ x: 560 }}
            loading={result.loading}
            rowKey={(row) => String(row.id)}
            columns={columns}
            dataSource={rows}
            rowSelection={{
              type: 'radio',
              selectedRowKeys: selected ? [selected] : [],
              onChange: (keys) => setSelected(String(keys[0])),
            }}
            pagination={{
              current: page,
              pageSize: 15,
              total: result.data?.meta.count ?? 0,
              onChange: (next) => {
                setPage(next);
                setSelected(undefined);
              },
              showSizeChanger: false,
            }}
          />
        )}
      </Space>
    </Modal>
  );
}

function ShipmentDetails({ id, actions }: { id?: Identifier | null; actions: React.ReactNode }) {
  const api = useAPIClient();
  const { token } = theme.useToken();
  const result = useRequest<Shipment | undefined>(
    () => (id == null ? Promise.resolve(undefined) : getShipment(api, id)),
    {
      ready: id != null,
      refreshDeps: [id],
    },
  );
  const record = result.data;
  return (
    <Flex
      vertical
      gap="small"
      style={{ background: token.colorFillQuaternary, borderRadius: token.borderRadius, padding: token.paddingSM }}
    >
      <Flex wrap align="center" justify="space-between" gap="small">
        {id == null ? (
          <Typography.Text type="secondary">Поставка не привязана</Typography.Text>
        ) : result.loading ? (
          <Spin size="small" />
        ) : result.error || !record ? (
          <Alert
            type="error"
            message="Не удалось открыть данные поставки"
            action={<Button onClick={result.refresh}>Повторить</Button>}
          />
        ) : (
          <Typography.Text strong>Поставка №{record.shipment_number}</Typography.Text>
        )}
        {actions}
      </Flex>
      {id != null && !result.loading && !result.error && record && (
        <>
          <Descriptions size="small" column={{ xs: 1, sm: 2, lg: 3 }}>
            <Descriptions.Item label="ТС">{shipmentVehicles(record)}</Descriptions.Item>
            <Descriptions.Item label="Номер ДТ">{record.declaration_number || '—'}</Descriptions.Item>
          </Descriptions>
          <Collapse
            size="small"
            items={[
              {
                key: 'declaration',
                label: 'Данные из ДТ',
                children: (
                  <>
                    <Descriptions size="small" column={{ xs: 1, sm: 2, lg: 3 }}>
                      <Descriptions.Item label="Дата выпуска ДТ">—</Descriptions.Item>
                      <Descriptions.Item label="Таможенные платежи по ДТ">—</Descriptions.Item>
                      <Descriptions.Item label="Инвойс ДТ">—</Descriptions.Item>
                      <Descriptions.Item label="Курс выпуска ($)">—</Descriptions.Item>
                      <Descriptions.Item label="Курс выпуска (¥)">—</Descriptions.Item>
                    </Descriptions>
                    <Typography.Text type="secondary">Автозаполнение из ДТ пока не подключено.</Typography.Text>
                  </>
                ),
              },
            ]}
          />
        </>
      )}
    </Flex>
  );
}

export function ShipmentField({
  value,
  onChange,
  disabled,
  id,
}: {
  value?: Identifier | null;
  onChange?: (id: Identifier | null) => void;
  disabled?: boolean;
  id?: string;
}) {
  const [choosing, setChoosing] = useState(false);
  return (
    <>
      <ShipmentDetails
        key={value ?? 'unlinked'}
        id={value}
        actions={
          !disabled && (
            <Space wrap>
              <Button id={id} onClick={() => setChoosing(true)}>
                {value != null ? 'Изменить привязку' : 'Привязать поставку'}
              </Button>
              {value != null && (
                <Button type="link" onClick={() => onChange?.(null)}>
                  Отвязать
                </Button>
              )}
            </Space>
          )
        }
      />
      {choosing && (
        <ShipmentPicker
          initial={value ?? undefined}
          onClose={() => setChoosing(false)}
          onSelect={(id) => {
            onChange?.(id);
            setChoosing(false);
          }}
        />
      )}
    </>
  );
}
