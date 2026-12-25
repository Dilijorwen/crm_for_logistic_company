/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { ShareAltOutlined } from '@ant-design/icons';
import { ForwardToChatModal } from '@log-company/plugin-chats/client';
import { useAPIClient } from '@nocobase/client';
import { Alert, Button, Flex, Spin, Tooltip, Typography } from 'antd';
import React, { useEffect, useState } from 'react';

interface Selection {
  kind: 'process' | 'run' | 'shipment';
  id: string;
  ownerId: string;
}
interface Preview {
  text: string;
  version: string;
}

export function DiscussionForwardAction({ kind, id, ownerId }: Partial<Selection>) {
  const [open, setOpen] = useState(false);
  if (!kind || !id || !ownerId) return null;
  const source = { kind, id, ownerId };
  return (
    <>
      <Tooltip title="Переслать">
        <Button
          type="text"
          size="small"
          icon={<ShareAltOutlined />}
          aria-label="Переслать"
          onClick={() => setOpen(true)}
        />
      </Tooltip>
      {open && <DiscussionForwardDialog source={source} onClose={() => setOpen(false)} />}
    </>
  );
}

export function DiscussionForwardDialog({ source, onClose }: { source?: Selection; onClose?(): void }) {
  if (!source || !onClose) return null;
  return <ForwardDialog key={[source.kind, source.id, source.ownerId].join(':')} source={source} onClose={onClose} />;
}

function ForwardDialog({ source, onClose }: { source: Selection; onClose(): void }) {
  const api = useAPIClient();
  const [preview, setPreview] = useState<Preview>();
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState('');
  const [requestId] = useState(() =>
    Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join(''),
  );
  const { kind, id, ownerId } = source;
  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const { data } = await api.request<{ data: Preview }>({
          url: 'discussionForwards:preview',
          method: 'get',
          params: { kind, id, ownerId },
          skipNotify: true,
        });
        if (active) setPreview(data.data);
      } catch (err) {
        if (active) setError(reason(err, 'Не удалось получить текст сообщения.'));
      }
    }
    load();
    return () => {
      active = false;
    };
  }, [api, kind, id, ownerId, revision]);

  async function submit(chatId: string) {
    if (!preview) return false;
    try {
      await api.request({
        url: 'discussionForwards:send',
        method: 'post',
        data: { kind, id, ownerId, version: preview.version, chatId, requestId },
        skipNotify: true,
      });
      return true;
    } catch (err) {
      const status = (err as { response?: { status?: number } }).response?.status;
      setError(reason(err, 'Не удалось переслать текст. Повторите попытку.'));
      if (status === 409 || status === 403) {
        setPreview(undefined);
        if (status === 409) setRevision((current) => current + 1);
      }
      return false;
    }
  }

  return (
    <ForwardToChatModal ready={!!preview} onClose={onClose} onSubmit={submit}>
      <Flex vertical gap={10} style={{ marginBottom: 12 }}>
        <Typography.Text strong>Только текст</Typography.Text>
        {error && (
          <Alert
            type="warning"
            showIcon
            message={error}
            action={
              !preview && (
                <Button
                  onClick={() => {
                    setError('');
                    setRevision((n) => n + 1);
                  }}
                >
                  Обновить
                </Button>
              )
            }
          />
        )}
        {preview ? (
          <div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxHeight: '22dvh', overflowY: 'auto' }}>
            {preview.text}
          </div>
        ) : (
          !error && <Spin aria-label="Загрузка текста" />
        )}
        <Typography.Text type="secondary">
          Все участники чата увидят этот текст. Он останется в чате даже после удаления оригинала или отзыва доступа.
          Вложения не отправляются.
        </Typography.Text>
      </Flex>
    </ForwardToChatModal>
  );
}

function reason(error: unknown, fallback: string) {
  const response = (error as { response?: { status?: number; data?: { errors?: Array<{ message?: string }> } } })
    ?.response;
  return response?.status && response.status < 500 ? response.data?.errors?.[0]?.message || fallback : fallback;
}
