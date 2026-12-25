/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { ShareAltOutlined } from '@ant-design/icons';
import { useAPIClient } from '@nocobase/client';
import { App, Flex, Typography, theme } from 'antd';
import React, { useState } from 'react';
import type { ChatMessage } from '../../../entities/chat';

export function DiscussionOrigin({ message }: { message: ChatMessage }) {
  const { token } = theme.useToken();
  return (
    <Flex align="center" gap={6} style={{ color: token.colorTextSecondary, fontSize: 14 }}>
      <ShareAltOutlined />
      {message.discussion?.label ? <OriginLink message={message} /> : 'Переслано из обсуждения'}
    </Flex>
  );
}

function OriginLink({ message }: { message: ChatMessage }) {
  const api = useAPIClient();
  const { message: notice } = App.useApp();
  const [hidden, setHidden] = useState(false);
  const { token } = theme.useToken();
  async function open() {
    const tab = window.open('about:blank', '_blank');
    if (!tab) return notice.warning('Разрешите открывать обсуждения в новой вкладке.');
    tab.opener = null;
    try {
      const { data } = await api.request<{ data: { url: string } }>({
        url: 'discussionForwards:open',
        method: 'get',
        params: { chatId: message.chatId, messageId: message.id },
        skipNotify: true,
      });
      const url = data.data.url;
      if (!url.startsWith('/admin/')) throw new Error('Недоступный адрес');
      tab.location.replace(url);
    } catch (error) {
      tab.close();
      const status = (error as { response?: { status?: number } }).response?.status;
      if (status === 404 || status === 403 || status === 401) {
        setHidden(true);
        notice.warning('Исходное сообщение недоступно.');
      } else notice.warning('Не удалось открыть источник. Повторите попытку.');
    }
  }
  if (hidden) return <Typography.Text type="secondary">Переслано из обсуждения</Typography.Text>;
  return (
    <button
      type="button"
      onClick={open}
      title="Открыть исходное сообщение в новой вкладке"
      style={{
        background: 'none',
        color: token.colorLink,
        border: 0,
        padding: 0,
        font: 'inherit',
        cursor: 'pointer',
        textAlign: 'start',
        overflowWrap: 'anywhere',
      }}
    >
      Из обсуждения · {[message.discussion?.label, message.discussion?.author].filter(Boolean).join(' · ')}
    </button>
  );
}
