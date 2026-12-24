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
import type { ChatSelection } from '../model/useChatSelection';

export function SelectionBar({ selection }: { selection: ChatSelection }) {
  const { count, selected, files, clear, download, downloading, openForward } = selection;
  const compact = !Grid.useBreakpoint().sm;
  if (!count) return null;
  return (
    <Flex align="center" wrap gap={8}>
      <Button type="text" aria-label="Отменить выбор" icon={<CloseOutlined />} onClick={clear} disabled={downloading} />
      <Typography.Text strong role="status" style={{ marginInlineEnd: 'auto' }}>
        Выбрано: {count}
      </Typography.Text>
      <Flex gap={8} wrap>
        {files.length ? (
          <Button
            aria-label={files.length > 1 ? `Скачать ZIP (${files.length})` : 'Скачать'}
            icon={compact ? undefined : <DownloadOutlined />}
            onClick={() => download(files)}
            loading={downloading}
          >
            {files.length > 1 ? (compact ? `ZIP (${files.length})` : `Скачать ZIP (${files.length})`) : 'Скачать'}
          </Button>
        ) : null}
        <Button
          aria-label="Переслать"
          type="primary"
          icon={compact ? undefined : <ShareAltOutlined />}
          disabled={downloading}
          onClick={() => openForward(selected)}
        >
          Переслать
        </Button>
      </Flex>
    </Flex>
  );
}
