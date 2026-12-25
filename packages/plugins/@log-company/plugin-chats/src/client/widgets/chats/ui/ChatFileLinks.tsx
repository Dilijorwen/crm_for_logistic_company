/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { DownloadOutlined, ExportOutlined } from '@ant-design/icons';
import { FileAttachment, useFilePreviewTab, type FilePreviewSource } from '@log-company/plugin-communication-ui/client';
import { useAPIClient } from '@nocobase/client';
import { App, Flex, Typography } from 'antd';
import React, { useMemo, useState, useEffect } from 'react';
import { saveBlob, type ChatMessage } from '../../../entities/chat';

type LinkedMessage = Pick<ChatMessage, 'id' | 'links'> &
  (Pick<ChatMessage, 'chatId' | 'deletedAt'> | { kind: 'process'; chatId?: never; deletedAt?: never });
type Props = { message: LinkedMessage; onSelect?(): void };
export function ChatFileLinks({ message, onSelect }: Partial<Props>) {
  if (!message || message.deletedAt || !message.links?.length) return null;
  return (
    <Flex vertical gap={4}>
      {message.links.map((_, position) => (
        <LinkedFile onSelect={onSelect} key={position} message={message} position={position} />
      ))}
    </Flex>
  );
}

function LinkedFile({ message, position, onSelect }: Props & { position: number }) {
  return useLinkedFile(message, position, true, onSelect).content;
}

type Protected = Awaited<ReturnType<NonNullable<FilePreviewSource['protectedPreview']>>>;
export function useLinkedFile(item: LinkedMessage, position: number, fileMenu: boolean, onSelect?: () => void) {
  const { chatId, id: messageId } = item;
  const link = !item.deletedAt && (fileMenu || item.links?.length === 1) ? item.links?.[position] : undefined;
  const api = useAPIClient();
  const { message } = App.useApp();
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => {
    setUnavailable(false);
  }, [link]);
  const { name, size, canDownload } = link ?? {};
  const source = useMemo<FilePreviewSource | undefined>(() => {
    if (!name) return;
    const params = { ...(chatId ? { chatId } : { kind: 'process' }), messageId, position };
    async function request<T>(mode: 'preview' | 'download', signal?: AbortSignal) {
      try {
        const response = await api.request<T>({
          url: 'fileForwards:open',
          method: 'get',
          params: { ...params, mode },
          ...(mode === 'download' && { responseType: 'blob' as const }),
          signal,
          skipNotify: true,
        });
        return response.data;
      } catch (error) {
        const status = (error as { response?: { status?: number } }).response?.status;
        if (!signal?.aborted && [401, 403, 404].includes(status ?? 0)) {
          setUnavailable(true);
        }
        throw error;
      }
    }
    return {
      name,
      size,
      load: async (signal) => {
        if (!canDownload) throw Error('Скачивание запрещено.');
        const blob = await request<Blob>('download', signal);
        if (!(blob instanceof Blob)) throw Error('Файл недоступен.');
        return blob;
      },
      ...(!canDownload && {
        protectedPreview: async (signal: AbortSignal) => (await request<{ data: Protected }>('preview', signal)).data,
      }),
    };
  }, [api, chatId, messageId, position, name, size, canDownload]);
  async function download() {
    if (!source) return;
    try {
      saveBlob(await source.load(new AbortController().signal), source.name);
    } catch {
      message.error('Не удалось скачать файл. Проверьте доступ.');
    }
  }
  const tab = useFilePreviewTab(unavailable ? undefined : source, canDownload ? download : undefined);
  if (!link) return { content: null };
  if (!source || unavailable) return { content: <Typography.Text type="secondary">Файл недоступен</Typography.Text> };
  const actions = [
    { key: 'open', icon: <ExportOutlined />, label: 'Открыть в новой вкладке', onClick: tab.open },
    ...(canDownload
      ? [{ key: 'download', icon: <DownloadOutlined aria-hidden="true" />, label: 'Скачать', onClick: download }]
      : []),
  ];
  return {
    actions,
    content: (
      <div style={{ maxWidth: '100%', marginBlock: 4 }}>
        <FileAttachment
          title={source.name}
          size={size}
          onOpen={onSelect ?? tab.open}
          items={fileMenu && !onSelect ? actions : undefined}
        />
        {tab.dialog}
      </div>
    ),
  };
}
