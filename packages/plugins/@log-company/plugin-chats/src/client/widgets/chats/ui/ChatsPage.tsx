/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { useMessageDraft } from '@log-company/plugin-communication-ui/client';
import { useCurrentUserContext } from '@nocobase/client';
import { PlusOutlined, ReloadOutlined } from '@ant-design/icons';
import { App, Button, Flex, Grid, Result, Spin, Typography, theme, ConfigProvider } from 'antd';
import React, { useState } from 'react';
import { useChatTranslation } from '../../../shared/lib';
import { useChatList } from '../../../entities/chat';
import { dispatchChatRefresh } from '../../../entities/chat';
import type { ChatListItem, ChatType } from '../../../entities/chat';
import { ChatList } from './ChatList';
import { ChatView } from './ChatView';
import { CreateChatModal } from '../../../features/create-chat';

export function ChatsPage() {
  const { t } = useChatTranslation();
  const { message } = App.useApp();
  const { token } = theme.useToken();
  const screens = Grid.useBreakpoint();
  const isNarrow = !screens.md;
  const { items, loading, error, refresh } = useChatList();
  const [selectedChatId, setSelectedChatId] = useState<string | null>(null);
  const currentUserId = useCurrentUserContext()?.data?.data?.id;
  const draft = useMessageDraft<File>(JSON.stringify([currentUserId, selectedChatId]));
  const [createType, setCreateType] = useState<ChatType | null>(null);

  const created = (chat: ChatListItem) => {
    setSelectedChatId(chat.id);
    dispatchChatRefresh();
  };

  const refreshList = async () => {
    const refreshed = await refresh();
    if (!refreshed) {
      message.error(t('errors.loadChats'));
    }
  };

  const listPanel = (
    <div
      style={{
        width: isNarrow ? '100%' : 'clamp(312px, 30%, 392px)',
        minWidth: 0,
        height: '100%',
        minHeight: 0,
        padding: isNarrow ? 12 : 16,
        borderRight: isNarrow ? 0 : `1px solid ${token.colorBorderSecondary}`,
        boxSizing: 'border-box',
        display: 'flex',
        flexDirection: 'column',
        flexShrink: 0,
      }}
    >
      <Flex justify="space-between" align="center" style={{ marginBottom: token.marginSM }}>
        <Typography.Title level={4} style={{ margin: 0, fontSize: 24 }}>
          {t('chat.chats')}
        </Typography.Title>
        <Flex gap={token.marginXXS}>
          <Button type="text" icon={<ReloadOutlined />} onClick={refreshList} aria-label={t('common.refresh')} />
          <Button
            type="primary"
            icon={<PlusOutlined />}
            onClick={() => setCreateType('direct')}
            aria-label={t('chat.new')}
          >
            {t('chat.new')}
          </Button>
        </Flex>
      </Flex>
      {loading && !items.length ? <Spin aria-label={t('common.loading')} /> : null}
      {error && !items.length ? <Result status="error" title={t('errors.loadChats')} /> : null}
      {(!loading && !error) || items.length ? (
        <ChatList
          items={items}
          selectedChatId={selectedChatId}
          onSelect={setSelectedChatId}
          onCreateGroup={() => setCreateType('group')}
        />
      ) : null}
    </div>
  );

  return (
    <ConfigProvider theme={{ token: { fontSize: 16, controlHeight: 44, borderRadius: 9 } }}>
      <App style={{ width: '100%', minWidth: 0, flex: 1 }}>
        <div
          style={{
            height: 'calc(100dvh - var(--nb-header-height, 48px))',
            minHeight: 0,
            background: token.colorBgContainer,
            overflow: 'hidden',
          }}
        >
          <Flex style={{ height: '100%', minWidth: 0 }}>
            {!isNarrow || !selectedChatId ? listPanel : null}
            {!isNarrow || selectedChatId ? (
              <div style={{ flex: 1, minWidth: 0, height: '100%', display: 'flex' }}>
                <ChatView
                  key={selectedChatId}
                  draft={draft}
                  chatId={selectedChatId}
                  chats={items}
                  onForwarded={(id) => setSelectedChatId((current) => (current === selectedChatId ? id : current))}
                  showBack={isNarrow}
                  onBack={() => setSelectedChatId(null)}
                  onLeft={() => {
                    draft.clear();
                    setSelectedChatId((current) => (current === selectedChatId ? null : current));
                    dispatchChatRefresh();
                  }}
                />
              </div>
            ) : null}
          </Flex>
          {createType ? (
            <CreateChatModal initialType={createType} open onClose={() => setCreateType(null)} onCreated={created} />
          ) : null}
        </div>
      </App>
    </ConfigProvider>
  );
}
