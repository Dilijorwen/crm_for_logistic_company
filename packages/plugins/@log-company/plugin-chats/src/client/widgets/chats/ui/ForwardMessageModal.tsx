/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { useAPIClient } from '@nocobase/client';
import { App, Empty, Flex, Modal, Radio, Typography } from 'antd';
import React, { useState } from 'react';
import {
  ChatAvatar,
  dispatchChatRefresh,
  errorMessage,
  forwardChatMessages,
  type ChatListItem,
} from '../../../entities/chat';
import type { SelectedMessage } from '../model/useChatSelection';
import { messageQuote, MessageQuote } from './MessageQuote';

interface Props {
  source: SelectedMessage[];
  currentUserId: string;
  chats: ChatListItem[];
  onClose: () => void;
  onForwarded: (id: string) => void;
}

export function ForwardMessageModal({ source, currentUserId, chats, onClose, onForwarded }: Props) {
  const api = useAPIClient();
  const { message } = App.useApp();
  const [requestId] = useState(() =>
    Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) => n.toString(16).padStart(2, '0')).join(''),
  );
  const [destination, setDestination] = useState<string>();
  const [sending, setSending] = useState(false);
  const sourceChatId = source[0].message.chatId;
  const choices = chats.filter((chat) => !chat.unavailable && chat.id !== sourceChatId);
  const canSend = choices.some((chat) => chat.id === destination);
  async function submit() {
    if (!canSend || !destination || sending) return;
    setSending(true);
    try {
      const items = source.map(({ message, files, whole }) => ({
        messageId: message.id,
        attachmentIds: whole ? undefined : files.map((file) => file.id),
      }));
      await forwardChatMessages(api, sourceChatId, items, destination, requestId);
      dispatchChatRefresh();
      onClose();
      onForwarded(destination);
    } catch (error) {
      message.error(errorMessage(error, 'Не удалось переслать выбранное'));
    } finally {
      setSending(false);
    }
  }
  return (
    <Modal
      open
      title={source.length === 1 && source[0].whole ? 'Переслать сообщение' : 'Переслать выбранное'}
      onCancel={() => {
        if (!sending) onClose();
      }}
      onOk={submit}
      okText="Переслать"
      cancelText="Отмена"
      confirmLoading={sending}
      okButtonProps={{ disabled: !canSend }}
      cancelButtonProps={{ disabled: sending }}
    >
      <Flex vertical gap={6} style={{ maxHeight: '22dvh', overflowY: 'auto' }}>
        {source.map(({ message, files, whole }) => (
          <div key={message.id}>
            <MessageQuote
              quote={{
                ...messageQuote(message),
                text: [whole ? message.text : null, ...files.map((file) => file.fileName)].filter(Boolean).join(' · '),
              }}
              currentUserId={currentUserId}
            />
          </div>
        ))}
      </Flex>
      {!choices.length ? (
        <Empty description="Нет других доступных чатов" />
      ) : (
        <Radio.Group
          aria-label="Чат получателя"
          value={destination}
          disabled={sending}
          onChange={(event) => setDestination(event.target.value)}
          style={{ width: '100%', maxHeight: '45dvh', overflowY: 'auto', marginTop: 12 }}
        >
          {choices.map((chat) => (
            <Radio key={chat.id} value={chat.id} style={{ display: 'flex', padding: '8px 4px' }}>
              <Flex gap={12} align="center">
                <ChatAvatar
                  size={38}
                  group={chat.type === 'group'}
                  identity={chat.type === 'group' ? chat.id : chat.peerId}
                  name={chat.title}
                />
                <Typography.Text style={{ overflowWrap: 'anywhere' }}>{chat.title}</Typography.Text>
              </Flex>
            </Radio>
          ))}
        </Radio.Group>
      )}
    </Modal>
  );
}
