/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { DownloadOutlined, ExportOutlined } from '@ant-design/icons';
import { FileAttachment, useFilePreviewTab } from '@log-company/plugin-communication-ui/client';
import React, { useMemo, useImperativeHandle } from 'react';
import type { AttachmentRecord } from '../model/useDiscussionThread';

function attachmentUrl(value?: string) {
  if (!value) return;
  try {
    const url = new URL(value, window.location.origin);
    if (url.protocol === 'https:' || url.protocol === 'http:') return url;
  } catch {
    return;
  }
}

export function prepareDiscussionAttachment(file: AttachmentRecord) {
  const title = file.title || file.filename || 'Файл ' + file.id;
  const extension = file.extname || file.filename?.match(/\.[a-z0-9]{1,10}$/i)?.[0] || '';
  const name = title.toLowerCase().endsWith(extension.toLowerCase()) ? title : title + extension;
  const url = attachmentUrl(file.url);
  const isLocal = url?.origin === window.location.origin;

  const openRef = React.createRef<() => void>();
  function openTab() {
    if (isLocal) openRef.current?.();
    else if (url) window.open(url.href, '_blank', 'noopener,noreferrer');
  }

  function download() {
    if (!url || !isLocal) return;
    const link = document.createElement('a');
    link.href = url.href;
    link.download = name;
    link.click();
  }

  const items = [];
  if (url) items.push({ key: 'open', label: 'Открыть в новой вкладке', icon: <ExportOutlined />, onClick: openTab });
  if (isLocal) items.push({ key: 'download', label: 'Скачать', icon: <DownloadOutlined />, onClick: download });
  return {
    id: file.id,
    name,
    size: file.size,
    previewUrl: isLocal ? url.href : undefined,
    openRef,
    openTab: url ? openTab : undefined,
    download,
    items,
  };
}

export function DiscussionAttachment({
  file,
  fileMenu,
  onSelect,
}: {
  onSelect?(): void;
  file: ReturnType<typeof prepareDiscussionAttachment>;
  fileMenu: boolean;
}) {
  const { name, size, previewUrl, openTab, download, items } = file;
  const source = useMemo(() => {
    if (!previewUrl) return;
    return {
      name,
      size,
      async load(signal: AbortSignal) {
        const response = await fetch(previewUrl, { signal, mode: 'same-origin' });
        if (!response.ok) throw new Error('Вложение недоступно.');
        return response.blob();
      },
    };
  }, [name, size, previewUrl]);

  const tab = useFilePreviewTab(source, download);
  useImperativeHandle(file.openRef, () => tab.open);
  return (
    <div style={{ maxWidth: '100%', marginBlock: 4 }}>
      <FileAttachment
        title={name}
        size={size}
        onOpen={onSelect ?? openTab}
        items={fileMenu && !onSelect ? items : undefined}
      />
      {tab.dialog}
    </div>
  );
}
