/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { Alert, Flex, Typography } from 'antd';
import React from 'react';
import type { WorkspaceDeletionPreview, WorkspaceDeletionRecord } from '../../../../shared/workspaceDeletion';

export function deletionRecordNumbers(records: readonly WorkspaceDeletionRecord[]): string {
  return records.map(({ number }) => (number === '—' ? 'без номера' : `№${number}`)).join(', ');
}

export function WorkspaceDeletionEffects({ preview }: { preview: WorkspaceDeletionPreview }) {
  return (
    <Flex vertical gap="middle" style={{ overflowWrap: 'anywhere' }}>
      {preview.runs.length > 0 && (
        <Typography.Text>
          Рейсы к удалению ({preview.runs.length}) · {deletionRecordNumbers(preview.runs)}
        </Typography.Text>
      )}
      {preview.shipments.length > 0 && (
        <Typography.Text>
          Поставки к удалению ({preview.shipments.length}) · {deletionRecordNumbers(preview.shipments)}
        </Typography.Text>
      )}
      <Typography.Text>Связанные документы и папки выбранных записей будут удалены.</Typography.Text>
      {preview.standaloneShipments.length > 0 && (
        <Typography.Text>
          Поставки, которые останутся без рейса · {deletionRecordNumbers(preview.standaloneShipments)}
        </Typography.Text>
      )}
      {preview.affectedRuns.length > 0 && (
        <Typography.Text>
          Рейсы, из которых исчезнут выбранные поставки · {deletionRecordNumbers(preview.affectedRuns)}
        </Typography.Text>
      )}
      {preview.emptiedRuns.length > 0 && (
        <Typography.Text>Рейсы, которые опустеют · {deletionRecordNumbers(preview.emptiedRuns)}</Typography.Text>
      )}
      <Alert type="warning" showIcon message="Удаление нельзя отменить." />
    </Flex>
  );
}
