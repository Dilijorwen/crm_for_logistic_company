/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import {
  DeleteOutlined,
  RollbackOutlined,
  ShareAltOutlined,
  CheckSquareOutlined,
  DownloadOutlined,
  ExportOutlined,
} from '@ant-design/icons';
import { App, Checkbox, Typography, type MenuProps } from 'antd';
import { MessageBubble, SystemMessage } from '@log-company/plugin-communication-ui/client';
import React from 'react';
import { useChatTranslation } from '../../../shared/lib';
import { AttachmentItem } from './AttachmentItem';
import { formatSystemMessage, errorMessage, type ChatMessage } from '../../../entities/chat';
import { MessageQuote, messageQuote } from './MessageQuote';
import type { ChatSelection } from '../model/useChatSelection';

import { ChatFileLinks, useLinkedFile } from './ChatFileLinks';
import { DiscussionOrigin } from './DiscussionOrigin';

interface MessageItemProps {
  message: ChatMessage;
  original?: ChatMessage;
  currentUserId: string;
  isGroup: boolean;
  onDelete: (messageId: string) => Promise<void>;
  onReply?: (id: string) => void;
  selection: ChatSelection;
}

export function MessageItem({
  message,
  original,
  currentUserId,
  isGroup,
  onReply,
  selection,
  onDelete,
}: MessageItemProps) {
  const { t } = useChatTranslation();
  const { modal, message: notice } = App.useApp();
  const openRef = React.useRef<() => void>(null);
  const singleLink = message.links?.length === 1;
  const link = useLinkedFile(message, 0, false, selection.count ? () => selection.toggle(message) : undefined);
  if (message.messageType === 'system') {
    return (
      <SystemMessage>
        {message.deletedAt ? t('messages.deleted') : formatSystemMessage(message.systemEvent, t)}
      </SystemMessage>
    );
  }
  const own = message.authorId === currentUserId;
  const quote =
    original?.deletedAt || message.reply?.deleted ? null : original ? messageQuote(original) : message.reply;
  const items: MenuProps['items'] = [];
  if (onReply)
    items.push({ key: 'reply', icon: <RollbackOutlined />, label: 'Ответить', onClick: () => onReply(message.id) });
  const { selected, count, toggle, openForward, download, downloading } = selection;
  const chosen = selected.find((item) => item.message.id === message.id);
  const selecting = Boolean(count && !message.deletedAt);
  items.push({
    key: 'forward',
    icon: <ShareAltOutlined />,
    label: 'Переслать',
    onClick: () => openForward([{ message, whole: true, files: message.attachments }]),
  });
  if (singleLink && link.actions) items.push(...link.actions);
  if (message.attachments.length === 1)
    items.push({
      key: 'open',
      icon: <ExportOutlined />,
      label: 'Открыть в новой вкладке',
      onClick: () => openRef.current?.(),
    });
  if (message.attachments.length)
    items.push({
      key: 'download',
      icon: <DownloadOutlined />,
      label: message.attachments.length === 1 ? 'Скачать' : 'Скачать все (ZIP)',
      disabled: downloading,
      onClick: () => download(message.attachments),
    });
  items.push({ key: 'select', icon: <CheckSquareOutlined />, label: 'Выбрать', onClick: () => toggle(message) });
  if (message.text && message.attachments.length === 1) {
    items.push({
      key: 'selectFile',
      icon: <CheckSquareOutlined />,
      label: 'Выбрать только файл',
      onClick: () => toggle(message, message.attachments[0]),
    });
  }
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
  return (
    <MessageBubble
      own={own}
      authorName={isGroup ? message.authorName : undefined}
      authorId={message.authorId}
      text={message.links?.length && !message.discussion ? null : message.text}
      createdAt={message.createdAt}
      forwardedFrom={message.discussion ? undefined : message.forwardedFrom}
      deletedLabel={message.deletedAt ? t('messages.deleted') : undefined}
      menu={{ items }}
      selected={chosen?.whole}
      onSelect={selecting ? () => toggle(message) : undefined}
      actions={
        selecting && (
          <Checkbox
            checked={Boolean(chosen?.whole)}
            indeterminate={Boolean(chosen && !chosen.whole)}
            aria-label={'Выбрать сообщение: ' + (message.text?.slice(0, 40) || message.attachments[0]?.fileName)}
            disabled={downloading}
            onChange={() => toggle(message)}
            style={{ padding: 10, flexShrink: 0 }}
          />
        )
      }
      quote={
        message.discussion && !message.deletedAt ? (
          <DiscussionOrigin message={message} />
        ) : (
          message.replyToMessageId &&
          (quote ? (
            <MessageQuote quote={quote} currentUserId={currentUserId} />
          ) : (
            <Typography.Text type="secondary" italic>
              Исходное сообщение недоступно
            </Typography.Text>
          ))
        )
      }
    >
      {singleLink ? (
        link.content
      ) : (
        <ChatFileLinks message={message} onSelect={selecting ? () => toggle(message) : undefined} />
      )}
      {message.attachments.map((attachment) => (
        <AttachmentItem
          key={attachment.id}
          openRef={message.attachments.length === 1 ? openRef : undefined}
          attachment={attachment}
          source={message}
          selection={selection}
          fileMenu={message.attachments.length > 1}
        />
      ))}
    </MessageBubble>
  );
}
