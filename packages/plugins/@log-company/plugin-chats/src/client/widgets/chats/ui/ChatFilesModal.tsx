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
import { listChatMessages, type ChatAttachment } from '../../../entities/chat';
import { AttachmentItem } from './AttachmentItem';

export function ChatFilesModal({ chatId, onClose }: { chatId: string; onClose: () => void }) {
  const api = useAPIClient();
  const [files, setFiles] = useState<ChatAttachment[]>([]);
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
        const batch = page.items.flatMap((item) => item.attachments);
        setFiles((current) => (cursor ? [...current, ...batch] : batch));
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
    <Modal open onCancel={onClose} title="Вложения чата" footer={null}>
      <Flex vertical gap={12} style={{ maxHeight: '60dvh', overflowY: 'auto' }}>
        {files.map((file) => (
          <AttachmentItem key={file.id} attachment={file} />
        ))}
        {loading ? (
          <Spin aria-label="Загрузка вложений" />
        ) : error ? (
          <>
            <Typography.Text type="danger">Не удалось загрузить вложения</Typography.Text>
            <Button onClick={() => setAttempt((value) => value + 1)}>Повторить</Button>
          </>
        ) : next ? (
          <Button onClick={() => setCursor(next)}>Показать ещё</Button>
        ) : !files.length ? (
          <Empty description="Вложений пока нет" />
        ) : null}
      </Flex>
    </Modal>
  );
}
