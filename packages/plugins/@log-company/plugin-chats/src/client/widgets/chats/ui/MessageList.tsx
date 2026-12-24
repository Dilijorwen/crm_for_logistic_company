/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { App, Button, Empty, Flex, Spin, theme } from 'antd';
import React, { useLayoutEffect, useMemo, useRef } from 'react';
import dayjs from 'dayjs';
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
  const { token } = theme.useToken();
  const containerRef = useRef<HTMLDivElement>(null);
  const lastId = useRef<string>();
  const atBottom = useRef(true);
  const byId = useMemo(() => new Map(messages.map((item) => [item.id, item])), [messages]);
  useLayoutEffect(() => {
    const box = containerRef.current;
    if (!box || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      if (atBottom.current) box.scrollTop = box.scrollHeight;
    });
    observer.observe(box);
    if (box.firstElementChild) observer.observe(box.firstElementChild);
    return () => observer.disconnect();
  }, [loading]);

  useLayoutEffect(() => {
    const container = containerRef.current;
    const last = messages.at(-1);
    if (!container || !last || last.id === lastId.current) return;
    if (!lastId.current || atBottom.current || last.authorId === currentUserId) {
      atBottom.current = true;
      container.scrollTop = container.scrollHeight;
    }
    lastId.current = last.id;
  }, [messages, currentUserId, loading]);

  const loadOlder = async (): Promise<void> => {
    try {
      const container = containerRef.current;
      const previousHeight = container?.scrollHeight || 0;
      const previousTop = container?.scrollTop || 0;
      const loaded = await onLoadOlder();
      if (loaded && container) {
        window.requestAnimationFrame(() => {
          container.scrollTop = previousTop + container.scrollHeight - previousHeight;
        });
      }
    } catch {
      message.error(t('errors.loadMessages'));
    }
  };

  if (loading) {
    return <Spin aria-label={t('common.loading')} style={{ margin: 'auto' }} />;
  }

  return (
    <div
      ref={containerRef}
      role="log"
      aria-live="polite"
      aria-label={t('messages.list')}
      onScroll={(event) => {
        const box = event.currentTarget;
        atBottom.current = box.scrollHeight - box.scrollTop - box.clientHeight < 60;
      }}
      style={{
        overflowY: 'auto',
        flex: 1,
        width: '100%',
        boxSizing: 'border-box',
        background: 'color-mix(in srgb, ' + token.colorBgLayout + ' 94%, ' + token.colorPrimary + ' 6%)',
        minWidth: 0,
        minHeight: 0,
        padding: 'var(--chat-gutter) var(--chat-gutter) var(--chat-history-bottom)',
      }}
    >
      <Flex vertical gap={14}>
        {hasOlder ? (
          <Button type="text" loading={loadingOlder} onClick={loadOlder}>
            {t('messages.loadOlder')}
          </Button>
        ) : null}
        {!messages.length ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('messages.empty')} /> : null}
        {messages.map((message, index) => (
          <React.Fragment key={message.id}>
            {!index || !dayjs(message.createdAt).isSame(messages[index - 1].createdAt, 'day') ? (
              <span
                style={{
                  alignSelf: 'center',
                  color: token.colorTextSecondary,
                  background: token.colorBgContainer,
                  padding: '4px 14px',
                  borderRadius: 18,
                  fontSize: 13,
                }}
              >
                {dayjs(message.createdAt).isSame(dayjs(), 'day')
                  ? 'Сегодня'
                  : dayjs(message.createdAt).isSame(dayjs().subtract(1, 'day'), 'day')
                    ? 'Вчера'
                    : dayjs(message.createdAt).format('DD.MM.YYYY')}
              </span>
            ) : null}
            <MessageItem
              isGroup={isGroup}
              currentUserId={currentUserId}
              onReply={onReply}
              selection={selection}
              original={message.replyToMessageId ? byId.get(message.replyToMessageId) : undefined}
              message={message}
              onDelete={onDelete}
            />
          </React.Fragment>
        ))}
      </Flex>
    </div>
  );
}
