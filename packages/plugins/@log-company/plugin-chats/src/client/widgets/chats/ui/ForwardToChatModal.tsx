/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { Alert, App, Button, Modal, Spin } from 'antd';
import React, { useRef, useState } from 'react';
import { dispatchChatRefresh, useChatList } from '../../../entities/chat';
import { ChatDestinations } from './ChatDestinations';

interface Props {
  children: React.ReactNode;
  ready: boolean;
  withLinks?: boolean;
  onClose(): void;
  onSubmit(chatId: string): Promise<boolean>;
}

export function ForwardToChatModal({ children, ready, onClose, onSubmit, withLinks }: Props) {
  const { items, loading, error, refresh } = useChatList();
  const { message } = App.useApp();
  const [destination, setDestination] = useState<string>();
  const [sending, setSending] = useState(false);
  const pending = useRef(false);
  const choices = items.filter((chat) => !chat.unavailable);
  const selected = choices.find((chat) => chat.id === destination);
  const enabled = ready && !loading && !error && !!selected;
  async function submit() {
    if (!selected || !enabled || pending.current) return;
    pending.current = true;
    setSending(true);
    try {
      if (await onSubmit(selected.id)) {
        dispatchChatRefresh();
        message.success((withLinks ? 'Отправлено в чат «' : 'Текст переслан в чат «') + selected.title + '»');
        onClose();
      }
    } finally {
      pending.current = false;
      setSending(false);
    }
  }
  return (
    <Modal
      open
      title="Переслать в чат"
      okText="Переслать"
      cancelText="Отмена"
      confirmLoading={sending}
      okButtonProps={{ disabled: !enabled }}
      cancelButtonProps={{ disabled: sending }}
      onOk={submit}
      onCancel={() => {
        if (!pending.current) onClose();
      }}
    >
      {children}
      {loading ? (
        <Spin aria-label="Загрузка чатов" />
      ) : error ? (
        <Alert
          type="warning"
          message="Не удалось загрузить чаты"
          action={<Button onClick={refresh}>Повторить</Button>}
        />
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
