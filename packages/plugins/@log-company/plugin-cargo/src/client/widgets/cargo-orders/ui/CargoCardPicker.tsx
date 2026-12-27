/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { LinkOutlined, SearchOutlined } from '@ant-design/icons';
import { ProcessCardSummary, transportIcon } from '@log-company/plugin-process-governance/client';
import { useAPIClient } from '@nocobase/client';
import { Alert, Button, Flex, Input, Space, Table, Typography } from 'antd';
import React, { useEffect, useState } from 'react';
import { listCargoCards, type CargoCard, type Identifier, type Page } from '../../../entities/cargo';

interface Props {
  initial?: Identifier;
  onSelect(id: Identifier): void;
  onClose(): void;
  saving?: boolean;
}

const plural = new Intl.PluralRules('ru');
function orderCount(count: number) {
  const rule = plural.select(count);
  return count ? count + ' ' + (rule === 'one' ? 'заказ' : rule === 'few' ? 'заказа' : 'заказов') : '—';
}

export function CargoCardPicker({ initial, onSelect, onClose, saving = false }: Props) {
  const api = useAPIClient();
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(initial == null ? undefined : String(initial));
  const [request, setRequest] = useState({ query: '', page: 1 });
  const [result, setResult] = useState<{ request: typeof request; rows?: Page<CargoCard> }>();
  useEffect(() => {
    const timer = setTimeout(
      () => setRequest((current) => (current.query === query.trim() ? current : { query: query.trim(), page: 1 })),
      250,
    );
    return () => clearTimeout(timer);
  }, [query]);
  useEffect(() => {
    let current = true;
    async function load() {
      const rows = await listCargoCards(api, request.page, request.query, () => current);
      if (current) setResult({ request, rows });
    }
    load().catch(() => {
      if (current) setResult({ request });
    });
    return () => {
      current = false;
    };
  }, [api, request]);
  const loading = result?.request !== request || query.trim() !== request.query;
  const rows = loading ? undefined : result?.rows;
  const card = rows?.data.find((row) => row.id === selected);
  return (
    <Flex vertical gap="middle">
      <Input
        prefix={<SearchOutlined />}
        style={{ maxWidth: 360, alignSelf: 'end' }}
        aria-label="Поиск карточки ДТ"
        placeholder="№ процесса или карточки, ТС, клиент, инвойс, ДТ"
        disabled={saving}
        allowClear
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setSelected(undefined);
        }}
      />
      {!loading && !rows ? (
        <Alert
          type="error"
          message="Не удалось загрузить карточки ДТ"
          action={<Button onClick={() => setRequest({ ...request })}>Повторить</Button>}
        />
      ) : (
        <Table<CargoCard>
          size="small"
          rowKey="id"
          loading={loading}
          scroll={{ x: 790 }}
          dataSource={rows?.data ?? []}
          rowSelection={{
            type: 'radio',
            selectedRowKeys: card ? [card.id] : [],
            getCheckboxProps: (row) => ({
              disabled: saving,
              'aria-label': 'Выбрать карточку ' + (row.processCardNumber ?? row.invoiceNumber ?? 'ДТ'),
            }),
            onChange: (keys) => setSelected(String(keys[0])),
          }}
          onRow={(row) => ({
            style: { cursor: saving ? 'default' : 'pointer' },
            onClick: () => {
              if (!saving) setSelected(row.id);
            },
          })}
          pagination={{
            current: request.page,
            pageSize: 15,
            total: result?.rows?.meta.count ?? 0,
            hideOnSinglePage: true,
            showSizeChanger: false,
            disabled: saving || loading,
            onChange: (page) => {
              setSelected(undefined);
              setRequest({ ...request, page });
            },
          }}
          columns={[
            { title: 'Процесс', width: 100, render: (_, row) => (row.processNumber ? '№' + row.processNumber : '—') },
            {
              title: 'Карточка ДТ',
              width: 285,
              render: (_, row) => (
                <Flex vertical gap={4}>
                  <ProcessCardSummary {...row} invoiceNumber={undefined} />
                  {row.importerName && <Typography.Text type="secondary">{row.importerName}</Typography.Text>}
                </Flex>
              ),
            },
            {
              title: 'ТС по карточке',
              render: (_, row) =>
                row.vehicles.length ? (
                  <Flex vertical>
                    {row.vehicles.map((vehicle) => (
                      <Space key={vehicle.id} align="center">
                        {transportIcon(vehicle.transport_type)}
                        {vehicle.registration_number || 'Без номера'}
                      </Space>
                    ))}
                  </Flex>
                ) : (
                  '—'
                ),
            },
            { title: 'Инвойс', dataIndex: 'invoiceNumber', render: (value) => value || '—' },
            { title: 'Уже привязано', width: 132, dataIndex: 'orders', render: orderCount },
          ]}
        />
      )}
      <Flex gap="small" justify="end">
        <Button onClick={onClose} disabled={saving}>
          Отмена
        </Button>
        <Button
          type="primary"
          icon={<LinkOutlined />}
          loading={saving}
          disabled={!card}
          onClick={() => card && onSelect(card.id)}
        >
          Привязать
        </Button>
      </Flex>
    </Flex>
  );
}
