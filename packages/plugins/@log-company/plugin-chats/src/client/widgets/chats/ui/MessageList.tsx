/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { App } from 'antd';
import { MessageFeed } from '@log-company/plugin-communication-ui/client';
import React, { useMemo } from 'react';
import { useChatTranslation } from '../../../shared/lib';
import type { ChatMessage } from '../../../entities/chat';
import { MessageItem } from './MessageItem';
import type { ChatSelection } from '../model/useChatSelection';

interface MessageListProps {
  isGroup: boolean;
  onReply?: (id: string) => void;
  selection: ChatSelection;
  messages: ChatMessage[];
  currentUserId: string;
  loading: boolean;
  loadingOlder: boolean;
  hasOlder: boolean;
  onLoadOlder: () => Promise<boolean>;
  onDelete: (messageId: string) => Promise<void>;
}

export function MessageList({
  isGroup,
  onReply,
  selection,
  messages,
  currentUserId,
  loading,
  loadingOlder,
  hasOlder,
  onLoadOlder,
  onDelete,
}: MessageListProps) {
  const { t } = useChatTranslation();
  const { message } = App.useApp();
  const byId = useMemo(() => new Map(messages.map((item) => [item.id, item])), [messages]);

  async function loadOlder() {
    try {
      return await onLoadOlder();
    } catch {
      message.error(t('errors.loadMessages'));
      return false;
    }
  }

  return (
    <MessageFeed
      items={messages}
      getKey={(item) => item.id}
      isOwn={(item) => item.authorId === currentUserId}
      loading={loading}
      loadingOlder={loadingOlder}
      hasOlder={hasOlder}
      onLoadOlder={loadOlder}
      label={t('messages.list')}
      olderLabel={t('messages.loadOlder')}
      emptyLabel={t('messages.empty')}
      renderMessage={(item) => (
        <MessageItem
          isGroup={isGroup}
          currentUserId={currentUserId}
          onReply={onReply}
          selection={selection}
          original={item.replyToMessageId ? byId.get(item.replyToMessageId) : undefined}
          message={item}
          onDelete={onDelete}
        />
      )}
    />
  );
}
