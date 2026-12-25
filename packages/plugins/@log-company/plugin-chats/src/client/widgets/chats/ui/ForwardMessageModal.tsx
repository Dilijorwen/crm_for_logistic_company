/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { CHAT_LIMITS } from '../../../../shared/chatLimits';
import { useAPIClient, useApp } from '@nocobase/client';
import { App, Button, Flex, Modal, Checkbox, Radio, Typography } from 'antd';
import React, { useState } from 'react';
import { dispatchChatRefresh, errorMessage, forwardChatMessages, type ChatListItem } from '../../../entities/chat';
import type { SelectedMessage } from '../model/useChatSelection';
import { messageQuote, MessageQuote } from './MessageQuote';

import { ChatDestinations } from './ChatDestinations';

interface Props {
  source: SelectedMessage[];
  currentUserId: string;
  chats: ChatListItem[];
  onClose: () => void;
  onSentToProcess?(): void;
  onForwarded: (id: string) => void;
}

export function ForwardMessageModal({ source, currentUserId, chats, onClose, onForwarded, onSentToProcess }: Props) {
  const api = useAPIClient();
  const { message } = App.useApp();
  const [requestId] = useState(() =>
    Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) => n.toString(16).padStart(2, '0')).join(''),
  );
  const [destination, setDestination] = useState<string>();
  const [sending, setSending] = useState(false);
  const [toProcess, setToProcess] = useState(false);
  const ProcessPanel = useApp().getComponent<{
    chatId: string;
    items: { messageId: string; attachmentIds?: string[]; textOnly?: true }[];
    content: 'text' | 'files' | 'both';
    requestId: string;
    sending: boolean;
    setSending(value: boolean): void;
    onClose(): void;
    onSent(): void;
  }>('ForwardToProcessPanel', false);
  const showProcess = !!ProcessPanel;
  const processSelected = showProcess && toProcess;
  const sourceChatId = source[0].message.chatId;
  const choices = chats.filter((chat) => !chat.unavailable && chat.id !== sourceChatId);
  const [textOnly, setTextOnly] = useState<string[]>([]);
  const unavailable = source.some(
    ({ message }) => !textOnly.includes(message.id) && message.links?.some((file) => !file.name),
  );
  const fileCount = source.reduce(
    (n, item) => n + item.files.length + (textOnly.includes(item.message.id) ? 0 : item.message.links?.length ?? 0),
    0,
  );
  const tooMany = fileCount > CHAT_LIMITS.maximumSelection;
  const canSend = !tooMany && !unavailable && choices.some((chat) => chat.id === destination);
  const items = source.map(({ message, files, whole }) => ({
    messageId: message.id,
    ...(textOnly.includes(message.id) && { textOnly: true as const }),
    ...(!whole && { attachmentIds: files.map((file) => file.id) }),
  }));
  const hasText = source.some(
    ({ message, whole }) => whole && message.text?.trim() && (!message.links?.length || message.discussion),
  );
  const content = fileCount ? (hasText ? 'both' : 'files') : 'text';
  async function submit() {
    if (processSelected || !canSend || !destination || sending) return;
    setSending(true);
    try {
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
      footer={processSelected ? null : undefined}
      onOk={submit}
      okText="Переслать"
      cancelText="Отмена"
      confirmLoading={sending}
      okButtonProps={{ disabled: !canSend }}
      cancelButtonProps={{ disabled: sending }}
    >
      {showProcess && (
        <Radio.Group
          aria-label="Куда переслать"
          value={processSelected ? 'process' : 'chat'}
          onChange={(event) => setToProcess(event.target.value === 'process')}
          disabled={sending}
          style={{ marginBottom: 16 }}
        >
          <Radio.Button value="chat">В чат</Radio.Button>
          <Radio.Button value="process">В процесс</Radio.Button>
        </Radio.Group>
      )}
      <Flex vertical gap={6} style={{ marginBottom: 12, maxHeight: '22dvh', overflowY: 'auto' }}>
        {source.map(({ message, files, whole }) => (
          <div key={message.id}>
            {message.links?.length && message.discussion ? (
              <Checkbox
                disabled={sending}
                checked={textOnly.includes(message.id)}
                onChange={(event) =>
                  setTextOnly(
                    event.target.checked ? [...textOnly, message.id] : textOnly.filter((id) => id !== message.id),
                  )
                }
              >
                Только текст
              </Checkbox>
            ) : null}
            <MessageQuote
              quote={{
                ...messageQuote(message),
                ...(message.forwardedFrom && { authorId: null, authorName: message.forwardedFrom }),
                text: [
                  whole && (!message.links?.length || message.discussion) ? message.text : null,
                  ...files.map((file) => file.fileName),
                  ...(textOnly.includes(message.id)
                    ? []
                    : message.links?.map((link) => link.name ?? 'Файл недоступен') ?? []),
                ]
                  .filter(Boolean)
                  .join(' · '),
              }}
              currentUserId={currentUserId}
            />
          </div>
        ))}
      </Flex>
      {tooMany && (
        <Typography.Text type="warning">
          Выберите не более {CHAT_LIMITS.maximumSelection} файлов с учётом ссылок.
        </Typography.Text>
      )}
      {unavailable && (
        <Typography.Text type="warning">
          Недоступные файлы нельзя переслать. Выберите только текст или исключите сообщение.
        </Typography.Text>
      )}
      {processSelected && ProcessPanel ? (
        unavailable || tooMany ? (
          <Flex justify="end">
            <Button onClick={onClose}>Отмена</Button>
          </Flex>
        ) : (
          <ProcessPanel
            key={sourceChatId + ':' + JSON.stringify(items)}
            chatId={sourceChatId}
            items={items}
            content={content}
            requestId={requestId}
            sending={sending}
            setSending={setSending}
            onClose={onClose}
            onSent={() => {
              onClose();
              onSentToProcess?.();
            }}
          />
        )
      ) : (
        <ChatDestinations
          choices={choices}
          destination={destination}
          sending={sending}
          setDestination={setDestination}
        />
      )}
    </Modal>
  );
}
