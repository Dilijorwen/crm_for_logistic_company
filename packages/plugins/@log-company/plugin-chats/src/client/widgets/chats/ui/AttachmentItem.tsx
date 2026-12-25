/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { CheckSquareOutlined, DownloadOutlined, ShareAltOutlined, ExportOutlined } from '@ant-design/icons';
import { FileAttachment, useFilePreviewTab } from '@log-company/plugin-communication-ui/client';
import { Button, Checkbox, Flex, Image, Spin, Typography, theme } from 'antd';
import React, { useMemo, useImperativeHandle } from 'react';
import {
  attachmentPreviewKind,
  useAttachmentPreview,
  type ChatAttachment,
  type ChatMessage,
} from '../../../entities/chat';
import type { ChatSelection } from '../model/useChatSelection';

interface AttachmentProps {
  attachment: ChatAttachment;
  source: ChatMessage;
  selection: ChatSelection;
  fileMenu: boolean;
  openRef?: React.Ref<() => void>;
}

export function AttachmentItem({ attachment, source, selection, fileMenu, openRef }: AttachmentProps) {
  const { token } = theme.useToken();
  const kind = attachmentPreviewKind(attachment.mimeType);
  const preview = useAttachmentPreview(attachment.id, kind !== null && kind !== 'document');
  const { count, selected, toggle, download: downloadFiles, downloading, openForward } = selection;
  const checked = selected.some((item) => item.files.some((file) => file.id === attachment.id));
  const download = () => downloadFiles([attachment]);
  const file = useMemo(
    () => ({
      name: attachment.fileName,
      size: attachment.size,
      load: preview.load,
    }),
    [attachment.fileName, attachment.size, preview.load],
  );

  const tab = useFilePreviewTab(file, download);
  useImperativeHandle(openRef, () => tab.open);
  const open = () => (count ? toggle(source, attachment) : tab.open());
  const menu = {
    items: [
      { key: 'open', label: 'Открыть в новой вкладке', icon: <ExportOutlined />, onClick: tab.open },
      { key: 'download', label: 'Скачать', icon: <DownloadOutlined />, disabled: downloading, onClick: download },
      {
        key: 'select',
        label: 'Выбрать файл',
        icon: <CheckSquareOutlined />,
        onClick: () => toggle(source, attachment),
      },
      {
        key: 'forward',
        label: 'Переслать',
        icon: <ShareAltOutlined />,
        onClick: () => openForward([{ message: source, files: [attachment], whole: false }]),
      },
    ],
  };

  return (
    <div
      ref={preview.containerRef}
      onClick={
        count
          ? (event) => {
              event.stopPropagation();
              if (!(event.target as Element).closest('button,input,label,video,audio,a,.ant-image,.ant-modal'))
                toggle(source, attachment);
            }
          : undefined
      }
      style={{
        maxWidth: '100%',
        marginBlock: 4,
        cursor: count ? 'pointer' : undefined,
        background: checked ? token.colorPrimaryBg : undefined,
        borderRadius: 8,
      }}
    >
      {kind === 'image' && preview.url ? (
        <Image
          preview={false}
          onClick={open}
          style={{ cursor: 'pointer', maxWidth: '100%', maxHeight: 320, objectFit: 'contain' }}
          src={preview.url}
          alt={attachment.fileName}
          width="min(280px, 100%)"
        />
      ) : null}
      {kind === 'video' && preview.url ? (
        <video
          src={preview.url}
          controls
          preload="metadata"
          aria-label={attachment.fileName}
          style={{ width: 320, maxWidth: '100%' }}
        />
      ) : null}
      {kind === 'audio' && preview.url ? (
        <audio
          src={preview.url}
          controls
          preload="metadata"
          aria-label={attachment.fileName}
          style={{ maxWidth: '100%' }}
        />
      ) : null}
      {kind !== 'document' && preview.loading ? <Spin size="small" aria-label="Загрузка вложения" /> : null}
      {preview.error ? (
        <Flex gap={4} align="center">
          <Typography.Text type="secondary">Не удалось открыть вложение</Typography.Text>
          <Button size="small" onClick={preview.request}>
            Повторить
          </Button>
        </Flex>
      ) : null}
      <FileAttachment
        title={file.name}
        size={file.size}
        onOpen={open}
        items={fileMenu && !count ? menu.items : undefined}
        selection={
          count ? (
            <Checkbox
              checked={checked}
              disabled={downloading}
              onChange={() => toggle(source, attachment)}
              aria-label={'Выбрать файл ' + file.name}
            />
          ) : null
        }
      />
      {tab.dialog}
    </div>
  );
}
