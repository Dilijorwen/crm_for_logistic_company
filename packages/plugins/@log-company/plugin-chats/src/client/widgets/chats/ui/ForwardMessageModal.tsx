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
  forwardChatMessage,
  type ChatListItem,
  type ChatMessage,
} from '../../../entities/chat';
import { messageQuote, MessageQuote } from './MessageQuote';

interface Props {
  source: ChatMessage;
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
  const choices = chats.filter((chat) => !chat.unavailable && chat.id !== source.chatId);
  const canSend = choices.some((chat) => chat.id === destination);
  async function submit() {
    if (!canSend || !destination || sending) return;
    setSending(true);
    try {
      await forwardChatMessage(api, source, destination, requestId);
      dispatchChatRefresh();
      onClose();
      onForwarded(destination);
    } catch (error) {
      message.error(errorMessage(error, 'Не удалось переслать сообщение'));
    } finally {
      setSending(false);
    }
  }
  return (
    <Modal
      open
      title="Переслать сообщение"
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
      <MessageQuote quote={messageQuote(source)} currentUserId={currentUserId} />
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
