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

export function deletionRecordNumbers(records: readonly WorkspaceDeletionRecord[], vehicles = false): string {
  return records
    .map(({ number, processNumber }) => {
      const label = number === '—' ? 'без номера' : vehicles ? number : `№${number}`;
      return processNumber ? `${label} (процесс №${processNumber})` : label;
    })
    .join(', ');
}

export function WorkspaceDeletionEffects({ preview }: { preview: WorkspaceDeletionPreview }) {
  return (
    <Flex vertical gap="middle" style={{ overflowWrap: 'anywhere' }}>
      {preview.processNumbers && preview.processNumbers.length > 0 && (
        <Typography.Text strong>
          Процессы целиком ({preview.processNumbers.length}) ·{' '}
          {preview.processNumbers.map((number) => '№' + number).join(', ')}
        </Typography.Text>
      )}
      {preview.runs.length > 0 && (
        <Typography.Text>
          ТС к удалению ({preview.runs.length}) · {deletionRecordNumbers(preview.runs, true)}
        </Typography.Text>
      )}
      {preview.shipments.length > 0 && (
        <Typography.Text>
          Карточки ДТ к удалению ({preview.shipments.length}) · {deletionRecordNumbers(preview.shipments)}
        </Typography.Text>
      )}
      <Typography.Text>Связанные документы и папки выбранных записей будут удалены.</Typography.Text>
      {preview.standaloneShipments.length > 0 && (
        <Typography.Text>
          Карточки ДТ, которые останутся без ТС · {deletionRecordNumbers(preview.standaloneShipments)}
        </Typography.Text>
      )}
      {preview.affectedRuns.length > 0 && (
        <Typography.Text>
          ТС, из которых исчезнут выбранные карточки ДТ · {deletionRecordNumbers(preview.affectedRuns, true)}
        </Typography.Text>
      )}
      {preview.emptiedRuns.length > 0 && (
        <Typography.Text>ТС, которые опустеют · {deletionRecordNumbers(preview.emptiedRuns, true)}</Typography.Text>
      )}
      <Alert type="warning" showIcon message="Удаление нельзя отменить." />
    </Flex>
  );
}
