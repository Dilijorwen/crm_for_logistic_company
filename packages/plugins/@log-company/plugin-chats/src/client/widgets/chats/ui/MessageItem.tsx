/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { DeleteOutlined, EllipsisOutlined, RollbackOutlined, ShareAltOutlined, CheckOutlined } from '@ant-design/icons';
import { App, Button, Dropdown, Flex, Typography, theme, type MenuProps } from 'antd';
import dayjs from 'dayjs';
import React from 'react';
import { useChatTranslation } from '../../../shared/lib';
import { AttachmentItem } from './AttachmentItem';
import { formatSystemMessage, ChatAvatar, authorColor, errorMessage, type ChatMessage } from '../../../entities/chat';
import { MessageQuote, messageQuote } from './MessageQuote';

interface MessageItemProps {
  message: ChatMessage;
  original?: ChatMessage;
  currentUserId: string;
  isGroup: boolean;
  onDelete: (messageId: string) => Promise<void>;
  onReply?: (id: string) => void;
  onForward: (id: string) => void;
}

export function MessageItem({
  message,
  original,
  currentUserId,
  isGroup,
  onReply,
  onForward,
  onDelete,
}: MessageItemProps) {
  const { t } = useChatTranslation();
  const { token } = theme.useToken();
  const { modal, message: notice } = App.useApp();
  if (message.messageType === 'system') {
    return (
      <Typography.Text type="secondary" style={{ alignSelf: 'center', fontSize: token.fontSizeSM }}>
        {message.deletedAt ? t('messages.deleted') : formatSystemMessage(message.systemEvent, t)}
      </Typography.Text>
    );
  }
  const own = message.authorId === currentUserId;
  const color = authorColor(token, message.authorId || message.authorName).color;
  const quote =
    original?.deletedAt || message.reply?.deleted ? null : original ? messageQuote(original) : message.reply;
  const items: MenuProps['items'] = [];
  if (onReply)
    items.push({ key: 'reply', icon: <RollbackOutlined />, label: 'Ответить', onClick: () => onReply(message.id) });
  items.push({ key: 'forward', icon: <ShareAltOutlined />, label: 'Переслать', onClick: () => onForward(message.id) });
  if (message.canDelete) {
    items.push(
      { type: 'divider' },
      {
        key: 'delete',
        danger: true,
        icon: <DeleteOutlined />,
        label: 'Удалить',
        onClick: () => {
          modal.confirm({
            title: t('messages.deleteConfirm'),
            okText: t('common.delete'),
            cancelText: t('common.cancel'),
            okButtonProps: { danger: true },
            onOk: async () => {
              try {
                await onDelete(message.id);
              } catch (error) {
                notice.error(errorMessage(error, 'Не удалось удалить сообщение'));
              }
            },
          });
        },
      },
    );
  }
  const menu = { items };
  const bubble = (
    <div
      style={{
        maxWidth: 'min(720px, 100%)',
        minWidth: 0,
        padding: '10px 15px',
        borderRadius: own ? '16px 16px 4px 16px' : '16px 16px 16px 4px',
        background: own
          ? 'color-mix(in srgb, ' + token.colorPrimaryBg + ' 84%, ' + token.colorPrimary + ' 16%)'
          : token.colorBgContainer,
        color: token.colorText,
        boxShadow: token.boxShadowTertiary,
        overflowWrap: 'anywhere',
        fontSize: 16,
        lineHeight: 1.5,
      }}
    >
      {isGroup ? (
        <div style={{ fontWeight: 650, fontSize: 14, color, marginBottom: 3 }}>{own ? 'Вы' : message.authorName}</div>
      ) : null}
      {message.deletedAt ? (
        <Typography.Text italic type="secondary">
          {t('messages.deleted')}
        </Typography.Text>
      ) : (
        <>
          {message.forwardedFrom ? (
            <Flex align="center" gap={6} style={{ color: token.colorTextSecondary, fontSize: 14, marginBottom: 4 }}>
              <ShareAltOutlined />
              Переслано · {message.forwardedFrom}
            </Flex>
          ) : null}
          {message.replyToMessageId ? (
            <div style={{ marginBottom: 6 }}>
              {quote ? (
                <MessageQuote quote={quote} currentUserId={currentUserId} />
              ) : (
                <Typography.Text type="secondary" italic>
                  Исходное сообщение недоступно
                </Typography.Text>
              )}
            </div>
          ) : null}
          {message.text ? <span style={{ whiteSpace: 'pre-wrap' }}>{message.text}</span> : null}
          {message.attachments.map((attachment) => (
            <AttachmentItem key={attachment.id} attachment={attachment} />
          ))}
        </>
      )}
      <time
        dateTime={message.createdAt}
        style={{
          display: 'inline-flex',
          gap: 4,
          alignItems: 'center',
          float: 'right',
          margin: '5px 0 -2px 14px',
          fontSize: 13,
          color: token.colorTextSecondary,
        }}
      >
        {dayjs(message.createdAt).format('HH:mm')}
        {own && !message.deletedAt ? (
          <CheckOutlined aria-label="Отправлено" style={{ color: token.colorPrimaryText }} />
        ) : null}
      </time>
    </div>
  );
  return (
    <Flex
      align="center"
      gap={6}
      style={{
        flexDirection: own ? 'row-reverse' : 'row',
        alignSelf: own ? 'flex-end' : 'flex-start',
        maxWidth: '100%',
        minWidth: 0,
      }}
    >
      {isGroup && !own ? (
        <div style={{ alignSelf: 'flex-end', flexShrink: 0 }}>
          <ChatAvatar name={message.authorName} identity={message.authorId} size={34} />
        </div>
      ) : null}
      {message.deletedAt ? (
        bubble
      ) : (
        <>
          <Dropdown menu={menu} trigger={['contextMenu']}>
            {bubble}
          </Dropdown>
          <Dropdown menu={menu} trigger={['click', 'contextMenu']} placement={own ? 'bottomRight' : 'bottomLeft'}>
            <Button
              type="text"
              aria-label="Действия с сообщением"
              icon={<EllipsisOutlined style={{ fontSize: 20 }} />}
              style={{ color: token.colorTextSecondary, flexShrink: 0 }}
            />
          </Dropdown>
        </>
      )}
    </Flex>
  );
}
