/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { CloseOutlined, DownloadOutlined, ShareAltOutlined } from '@ant-design/icons';
import { Button, Flex, Typography, Grid } from 'antd';
import React from 'react';

export function MessageSelectionBar({
  count,
  clear,
  forward,
  disabled,
  fileCount = 0,
  download,
  downloading = false,
}: {
  count: number;
  disabled?: boolean;
  clear(): void;
  forward(): void;
  fileCount?: number;
  download?(): void;
  downloading?: boolean;
}) {
  const compact = !Grid.useBreakpoint().sm;
  if (!count) return null;
  return (
    <Flex align="center" wrap gap={8}>
      <Button type="text" aria-label="Отменить выбор" icon={<CloseOutlined />} onClick={clear} disabled={downloading} />
      <Typography.Text strong role="status" style={{ marginInlineEnd: 'auto' }}>
        Выбрано: {count}
      </Typography.Text>
      <Flex gap={8} wrap>
        {fileCount ? (
          <Button
            aria-label={fileCount > 1 ? `Скачать ZIP (${fileCount})` : 'Скачать'}
            icon={compact ? undefined : <DownloadOutlined />}
            onClick={download}
            loading={downloading}
          >
            {fileCount > 1 ? (compact ? `ZIP (${fileCount})` : `Скачать ZIP (${fileCount})`) : 'Скачать'}
          </Button>
        ) : null}
        <Button
          aria-label="Переслать"
          type="primary"
          icon={compact ? undefined : <ShareAltOutlined />}
          disabled={downloading || disabled}
          onClick={forward}
        >
          Переслать
        </Button>
      </Flex>
    </Flex>
  );
}
