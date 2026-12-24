/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React from 'react';
import { Button, Flex, Tag, Typography } from 'antd';
import { LOGISTICS_STATUS_OPTIONS } from '../../../shared/logistics';

interface ProcessCardSummaryProps {
  processCardNumber?: number;
  chineseClientName?: string;
  invoiceNumber?: string;
  declarationNumber?: string;
  applicationNumber?: string;
  status?: unknown;
  onOpen?(): void;
}

export function ProcessCardSummary({
  processCardNumber,
  chineseClientName,
  invoiceNumber,
  declarationNumber,
  applicationNumber,
  status,
  onOpen,
}: ProcessCardSummaryProps) {
  const title = processCardNumber == null ? 'Карточка ДТ' : 'Карточка №' + processCardNumber;
  const label = chineseClientName ? title + ' · ' + chineseClientName : title;
  const option = LOGISTICS_STATUS_OPTIONS.find(({ value }) => value === status);
  const declaration = declarationNumber?.trim();
  const application = applicationNumber?.trim();
  return (
    <Flex vertical gap={4} style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
      <Flex wrap align="center" justify="space-between" gap="small">
        {onOpen ? (
          <Button
            type="link"
            style={{
              height: 'auto',
              padding: 0,
              fontWeight: 600,
              textAlign: 'start',
              whiteSpace: 'normal',
              textDecoration: 'underline',
            }}
            onClick={onOpen}
          >
            {label}
          </Button>
        ) : (
          <Typography.Text strong>{label}</Typography.Text>
        )}
        {typeof status === 'string' && status && (
          <Tag style={{ whiteSpace: 'normal', marginInlineEnd: 0 }} color={option?.color}>
            {option?.label ?? status}
          </Tag>
        )}
      </Flex>
      {invoiceNumber !== undefined && <div>Инвойс · {invoiceNumber || '—'}</div>}
      {declaration ? <div>ДТ · {declaration}</div> : application ? <div>ЗВ · {application}</div> : null}
    </Flex>
  );
}
