/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import {
  DownloadOutlined,
  FileOutlined,
  ExportOutlined,
  ShareAltOutlined,
  EllipsisOutlined,
  CheckSquareOutlined,
} from '@ant-design/icons';
import { filePreviewTypes } from '@nocobase/plugin-file-manager/client';
import { Button, Checkbox, Dropdown, Flex, Image, Modal, Spin, Typography, theme } from 'antd';
import React, { useState } from 'react';
import { useAttachmentPreview } from '../../../entities/chat';
import { attachmentPreviewKind } from '../../../entities/chat';
import { formatFileSize } from '../../../entities/chat';
import type { ChatAttachment, ChatMessage } from '../../../entities/chat';
import type { ChatSelection } from '../model/useChatSelection';

interface AttachmentProps {
  attachment: ChatAttachment;
  source: ChatMessage;
  selection: ChatSelection;
  fileMenu: boolean;
}

export function AttachmentItem({ attachment, source, selection, fileMenu }: AttachmentProps) {
  const { token } = theme.useToken();
  const kind = attachmentPreviewKind(attachment.mimeType);
  const preview = useAttachmentPreview(attachment.id, kind !== null && kind !== 'document');
  const [open, setOpen] = useState(false);
  const { count, selected, toggle, download: downloadFiles, downloading, openForward } = selection;
  const checked = selected.some((item) => item.files.some((file) => file.id === attachment.id));
  const download = () => downloadFiles([attachment]);
  const menu = {
    items: [
      { key: 'download', label: 'Скачать', icon: <DownloadOutlined />, disabled: downloading, onClick: download },
      {
        key: 'select',
        label: 'Выбрать файл',
        icon: <CheckSquareOutlined />,
        onClick: () => toggle(source, attachment),
      },
      {
        key: 'forward',
        label: 'Переслать файл',
        icon: <ShareAltOutlined />,
        onClick: () => openForward([{ message: source, files: [attachment], whole: false }]),
      },
    ],
  };

  const previewFile = {
    url: preview.url,
    filename: attachment.fileName,
    title: attachment.fileName,
    mimetype: attachment.mimeType,
  };
  const PdfPreviewer =
    attachment.mimeType === 'application/pdf' ? filePreviewTypes.getTypeByFile(previewFile)?.Previewer : undefined;
  const documentContent = preview.url ? (
    PdfPreviewer ? (
      <div style={{ height: '70vh', overflowY: 'auto' }}>
        <PdfPreviewer file={previewFile} index={0} list={[previewFile]} onDownload={download} />
      </div>
    ) : (
      <iframe title={attachment.fileName} src={preview.url} style={{ width: '100%', height: '70vh', border: 0 }} />
    )
  ) : preview.loading ? (
    <Spin aria-label="Загрузка вложения" />
  ) : null;

  const card = (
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
          src={preview.url}
          alt={attachment.fileName}
          width="min(280px, 100%)"
          style={{ maxWidth: '100%', maxHeight: 320, objectFit: 'contain' }}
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
      <Flex gap={8} align="center">
        {count ? (
          <Checkbox
            checked={checked}
            disabled={downloading}
            onChange={() => toggle(source, attachment)}
            aria-label={`Выбрать файл ${attachment.fileName}`}
            style={{ padding: 8, flexShrink: 0 }}
          />
        ) : (
          <Flex
            align="center"
            justify="center"
            style={{
              height: 40,
              width: 40,
              flexShrink: 0,
              borderRadius: 9,
              background: attachment.mimeType === 'application/pdf' ? token.colorErrorBg : token.colorPrimaryBg,
              color: attachment.mimeType === 'application/pdf' ? token.colorErrorText : token.colorPrimaryText,
              fontWeight: 700,
              fontSize: 13,
            }}
          >
            {attachment.mimeType === 'application/pdf' ? 'PDF' : <FileOutlined style={{ fontSize: 20 }} />}
          </Flex>
        )}
        <div style={{ flex: '1 1 auto', minWidth: 0, overflowWrap: 'anywhere' }}>
          <Typography.Text strong>{attachment.fileName}</Typography.Text>
          <Flex gap={6} wrap align="center" style={{ color: token.colorTextSecondary, fontSize: 13 }}>
            {formatFileSize(attachment.size)}
            {kind === 'document' ? (
              <Button
                size="small"
                type="link"
                style={{ padding: 0 }}
                onClick={() => {
                  preview.request();
                  setOpen(true);
                }}
              >
                Открыть
              </Button>
            ) : null}
          </Flex>
        </div>
        {fileMenu && !count ? (
          <Dropdown menu={menu} trigger={['click']}>
            <Button
              type="text"
              style={{ flexShrink: 0 }}
              icon={<EllipsisOutlined />}
              aria-label={`Действия с файлом ${attachment.fileName}`}
            />
          </Dropdown>
        ) : null}
      </Flex>
      <Modal
        open={open}
        destroyOnClose
        onCancel={() => setOpen(false)}
        title={attachment.fileName}
        width="min(1000px, 95vw)"
        footer={
          preview.url ? (
            <a href={preview.url} target="_blank" rel="noopener noreferrer">
              <ExportOutlined /> Открыть в новой вкладке
            </a>
          ) : null
        }
      >
        {documentContent}
        {preview.error ? <Button onClick={preview.request}>Повторить загрузку</Button> : null}
      </Modal>
    </div>
  );
  if (!fileMenu || count) return card;
  return (
    <div onContextMenu={(event) => event.stopPropagation()}>
      <Dropdown trigger={['contextMenu']} menu={menu}>
        {card}
      </Dropdown>
    </div>
  );
}
