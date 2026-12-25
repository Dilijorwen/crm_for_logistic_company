/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { useAPIClient } from '@nocobase/client';
import { Button, Empty, Flex, Modal, Spin, Typography } from 'antd';
import React, { useEffect, useState } from 'react';
import { listChatMessages, type ChatMessage, type ChatListItem } from '../../../entities/chat';
import { useChatSelection } from '../model/useChatSelection';
import { SelectionBar } from './SelectionBar';
import { ForwardMessageModal } from './ForwardMessageModal';
import { ChatFileLinks } from './ChatFileLinks';
import { AttachmentItem } from './AttachmentItem';

interface Props {
  chatId: string;
  history: ChatMessage[];
  onClose: () => void;
  currentUserId: string;
  chats: ChatListItem[];
  onForwarded: (id: string) => void;
}

export function ChatFilesModal({ chatId, history, onClose, currentUserId, chats, onForwarded }: Props) {
  const api = useAPIClient();
  const [pages, setPages] = useState<ChatMessage[]>([]);
  const [initial] = useState(() => new Map(history.map((message) => [message.id, message])));
  const current = new Map(history.map((message) => [message.id, message]));
  const messages = pages
    .map((item) => {
      const updated = current.get(item.id);
      if (!updated || updated.deletedAt) return updated ?? item;
      // The file list can contain a newer permissions check than the initial chat history.
      return item.links?.length && updated === initial.get(item.id) ? item : updated;
    })
    .filter((item) => !item.deletedAt && (item.attachments.length || item.links?.length));
  const selection = useChatSelection(messages);
  const [cursor, setCursor] = useState<string | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      setError(false);
      try {
        const page = await listChatMessages(api, chatId, cursor, true);
        if (!active) return;
        const batch = [...page.items].reverse();
        setPages((previous) => {
          if (!cursor) return batch;
          const known = new Set(previous.map((message) => message.id));
          return [...batch.filter((message) => !known.has(message.id)), ...previous];
        });
        setNext(page.nextCursor);
      } catch {
        if (active) setError(true);
      } finally {
        if (active) setLoading(false);
      }
    }
    load();
    return () => {
      active = false;
    };
  }, [api, chatId, cursor, attempt]);
  return (
    <Modal
      open
      onCancel={onClose}
      title="Вложения чата"
      footer={selection.count ? <SelectionBar selection={selection} /> : null}
    >
      {selection.forward.length ? (
        <ForwardMessageModal
          source={selection.forward}
          chats={chats}
          currentUserId={currentUserId}
          onForwarded={onForwarded}
          onSentToProcess={selection.clear}
          onClose={selection.closeForward}
        />
      ) : null}
      <Flex vertical gap={12} style={{ maxHeight: '60dvh', overflowY: 'auto' }}>
        {messages.some((item) => item.links?.length) && (
          <>
            <Typography.Text strong>Файлы из обсуждений и документов</Typography.Text>
            {[...messages].reverse().map((source) => (
              <ChatFileLinks key={source.id} message={source} />
            ))}
            {messages.some((item) => item.attachments.length > 0) && (
              <Typography.Text strong>Вложения чата</Typography.Text>
            )}
          </>
        )}
        {[...messages]
          .reverse()
          .flatMap((source) =>
            source.attachments.map((file) => (
              <AttachmentItem key={file.id} attachment={file} source={source} selection={selection} fileMenu />
            )),
          )}
        {loading ? (
          <Spin aria-label="Загрузка вложений" />
        ) : error ? (
          <>
            <Typography.Text type="danger">Не удалось загрузить вложения</Typography.Text>
            <Button onClick={() => setAttempt((value) => value + 1)}>Повторить</Button>
          </>
        ) : next ? (
          <Button onClick={() => setCursor(next)}>Показать ещё</Button>
        ) : !messages.length ? (
          <Empty description="Вложений пока нет" />
        ) : null}
      </Flex>
    </Modal>
  );
}
