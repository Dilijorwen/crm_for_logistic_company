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
import { Alert, Button, Collapse, Flex, Modal, Skeleton, Typography, theme } from 'antd';
import { loadCargoTransport, type CargoTransportInfo, type Identifier } from '../../../entities/cargo';
import { CargoCardPicker } from './CargoCardPicker';
import { CargoTransportSummary } from './CargoTransport';
import { CardData } from './ProcessOrderForm';

function ShipmentDetails({ id }: { id: Identifier }) {
  const api = useAPIClient();
  const result = useRequest<Map<string, CargoTransportInfo>>(() => loadCargoTransport(api, [String(id)]), {
    refreshDeps: [id, api.auth.role, api.auth.token],
  });
  if (result.loading) return <Skeleton active title={false} paragraph={{ rows: 2 }} />;
  if (result.error) {
    return (
      <Alert
        type="error"
        message="Не удалось загрузить карточку ДТ"
        action={<Button onClick={result.refresh}>Повторить</Button>}
      />
    );
  }
  const card = result.data?.get(String(id));
  if (!card) return <Typography.Text type="secondary">Карточка ДТ недоступна</Typography.Text>;
  return (
    <>
      <CargoTransportSummary inline transport={card} />
      <Collapse
        size="small"
        items={[
          {
            key: 'declaration',
            label: 'Данные из карточки ДТ',
            children: (
              <CardData
                card={{
                  declaration: card.declarationNumber,
                  application: card.applicationNumber,
                  invoice: card.invoiceNumber,
                  invoiceValue: card.invoiceValue,
                  customsPayments: card.customsPayments,
                  status: card.status,
                  importerName: card.importerName,
                }}
              />
            ),
          },
        ]}
      />
    </>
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
  const { token } = theme.useToken();
  const [choosing, setChoosing] = useState(false);
  const close = () => setChoosing(false);
  return (
    <Flex
      vertical
      gap="small"
      style={{ borderTop: '1px solid ' + token.colorBorderSecondary, paddingTop: token.paddingSM }}
    >
      <Flex wrap align="center" justify="space-between" gap="small">
        {value == null ? (
          <Typography.Text type="secondary">Без карточки ДТ</Typography.Text>
        ) : (
          <Typography.Text strong>Перевозка</Typography.Text>
        )}
        {!disabled && (
          <Flex wrap gap="small">
            <Button id={id} onClick={() => setChoosing(true)}>
              {value != null ? 'Изменить привязку' : 'Привязать к карточке ДТ'}
            </Button>
            {value != null && (
              <Button type="link" onClick={() => onChange?.(null)}>
                Отвязать
              </Button>
            )}
          </Flex>
        )}
      </Flex>
      {value != null && <ShipmentDetails key={value} id={value} />}
      {!disabled && choosing && (
        <Modal open title="Выберите карточку ДТ" footer={null} width={920} onCancel={close}>
          <CargoCardPicker
            initial={value ?? undefined}
            onClose={close}
            onSelect={(shipmentId) => {
              onChange?.(shipmentId);
              close();
            }}
          />
        </Modal>
      )}
    </Flex>
  );
}
