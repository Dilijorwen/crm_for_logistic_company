/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { Badge, Flex, Tag, Typography, theme } from 'antd';
import { useCurrentUserContext } from '@nocobase/client';
import dayjs from 'dayjs';
import React from 'react';
import { useChatTranslation } from '../../../shared/lib';
import { formatSystemMessage, ChatAvatar, authorColor } from '../../../entities/chat';
import type { ChatListItem as ChatListItemType } from '../../../entities/chat';

interface ChatListItemProps {
  item: ChatListItemType;
  selected: boolean;
  onSelect: (chatId: string) => void;
}

export function ChatListItem({ item, selected, onSelect }: ChatListItemProps) {
  const { t } = useChatTranslation();
  const { token } = theme.useToken();
  const lastMessage = item.lastMessage;
  const user = useCurrentUserContext();
  const own = lastMessage?.authorId === String(user?.data?.data?.id);
  const preview = lastMessage?.deleted
    ? t('messages.deleted')
    : lastMessage?.messageType === 'system'
      ? formatSystemMessage(lastMessage.systemEvent, t)
      : lastMessage?.text || (lastMessage?.messageType === 'file' ? t('messages.attachment') : t('messages.none'));

  return (
    <button
      type="button"
      aria-current={selected ? 'page' : undefined}
      aria-label={t('chat.open', { title: item.title })}
      onClick={() => onSelect(item.id)}
      style={{
        width: '100%',
        display: 'block',
        font: 'inherit',
        border: 0,
        borderRadius: token.borderRadiusLG,
        padding: token.paddingSM,
        background: selected ? token.colorPrimaryBg : 'transparent',
        color: token.colorText,
        cursor: 'pointer',
        textAlign: 'left',
      }}
    >
      <Flex gap={token.marginSM} align="center">
        <ChatAvatar
          name={item.title}
          identity={item.type === 'group' ? item.id : item.peerId}
          group={item.type === 'group'}
        />
        <div style={{ minWidth: 0, flex: 1 }}>
          <Flex justify="space-between" gap={token.marginXS} align="center">
            <Typography.Text strong ellipsis style={{ minWidth: 0 }}>
              {item.title}
            </Typography.Text>
            {lastMessage ? (
              <Typography.Text type="secondary" style={{ fontSize: token.fontSizeSM, whiteSpace: 'nowrap' }}>
                {dayjs(lastMessage.createdAt).format('HH:mm')}
              </Typography.Text>
            ) : null}
          </Flex>
          <Flex gap={token.marginXS} align="center">
            <Typography.Text type="secondary" ellipsis style={{ flex: 1, minWidth: 0, fontSize: token.fontSizeSM }}>
              {lastMessage &&
                !lastMessage.deleted &&
                lastMessage.messageType !== 'system' &&
                (own ? (
                  <strong>Вы: </strong>
                ) : item.type === 'group' ? (
                  <strong style={{ color: authorColor(token, lastMessage.authorId || lastMessage.authorName).color }}>
                    {lastMessage.authorName.split(' ')[0]}:{' '}
                  </strong>
                ) : null)}
              {preview}
            </Typography.Text>
            {item.unreadCount > 0 ? (
              <Badge count={item.unreadCount} overflowCount={99} color={token.colorPrimary} />
            ) : null}
            {item.unavailable ? <Tag color="default">{t('users.deleted')}</Tag> : null}
          </Flex>
        </div>
      </Flex>
    </button>
  );
}
