/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { Alert, Button, Modal, Space, Spin } from 'antd';
import React, { useEffect, useState } from 'react';
import { canPreviewDocument, previewSizeLimit, readDocumentPreview, type PreviewContent } from './readFilePreview';
import { openFilePreviewTab } from './openFilePreviewTab';
import { PreviewBody } from './PreviewBody';

export interface FilePreviewSource {
  name: string;
  size?: number;
  load(signal: AbortSignal): Promise<Blob>;
  protectedPreview?(signal: AbortSignal): Promise<Exclude<PreviewContent, { kind: 'media' }>>;
}

export function useFilePreviewTab(
  file: FilePreviewSource | undefined,
  onDownload?: React.ComponentProps<typeof FilePreviewDialog>['onDownload'],
) {
  const [fallback, setFallback] = useState(false);
  function open() {
    if (!file) return;
    const opened = openFilePreviewTab(file.name, (close) => (
      <FilePreviewDialog file={file} onDownload={onDownload} onClose={close} inTab />
    ));
    setFallback(!opened);
  }
  return {
    open,
    dialog:
      fallback && file ? (
        <FilePreviewDialog file={file} onDownload={onDownload} onClose={() => setFallback(false)} onOpenTab={open} />
      ) : null,
  };
}

export function FilePreviewDialog({
  file,
  onDownload,
  onOpenTab,
  onClose,
  onRename,
  inTab = false,
}: {
  file: FilePreviewSource;
  onDownload?(failed: (text: string) => void): Promise<void> | void;
  onOpenTab?(): void;
  onClose(): void;
  onRename?(): void;
  inTab?: boolean;
}) {
  const [trigger] = useState(() => (inTab ? null : document.activeElement));
  const [result, setResult] = useState<{ file: FilePreviewSource; content?: PreviewContent }>();
  const [attempt, setAttempt] = useState(0);
  const content = result?.file === file ? result.content : undefined;
  const error = result?.file === file && !result.content;
  const canDownload = !file.protectedPreview && !!onDownload;
  const [downloading, setDownloading] = useState(false);
  const [downloadFailed, setDownloadFailed] = useState(false);
  const canPreview = canPreviewDocument(file.name);
  const previewTooLarge =
    canPreview && file.size !== undefined && file.size > (canDownload ? previewSizeLimit(file.name) : 20 * 1024 * 1024);
  useEffect(() => {
    setResult(undefined);
    if (previewTooLarge) return;
    if (!canPreview) {
      setResult({ file, content: { kind: 'unsupported' } });
      return;
    }
    const controller = new AbortController();
    async function load() {
      try {
        if (file.protectedPreview) {
          const preview = await file.protectedPreview(controller.signal);
          if (!controller.signal.aborted) setResult({ file, content: preview });
          return;
        }
        const data = await file.load(controller.signal);
        if (controller.signal.aborted) return;
        const preview = await readDocumentPreview(file.name, data);
        if (!controller.signal.aborted) setResult({ file, content: preview });
      } catch {
        if (!controller.signal.aborted) setResult({ file });
      }
    }
    load();
    return () => controller.abort();
  }, [attempt, canPreview, file, previewTooLarge]);

  function close() {
    onClose();
    if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true });
  }

  async function download() {
    if (!onDownload || file.protectedPreview) return;
    setDownloading(true);
    setDownloadFailed(false);
    try {
      await onDownload(() => setDownloadFailed(true));
    } catch {
      setDownloadFailed(true);
    } finally {
      setDownloading(false);
    }
  }

  const body = (
    <Space direction="vertical" style={{ width: '100%' }}>
      {downloadFailed && <Alert type="error" showIcon message="Не удалось скачать файл." />}
      {previewTooLarge ? (
        <Alert
          type="info"
          showIcon
          message={
            canDownload
              ? 'Файл слишком большой для предпросмотра. Его можно скачать.'
              : 'Файл слишком большой для предпросмотра.'
          }
        />
      ) : error ? (
        <Alert
          type="warning"
          showIcon
          message="Не удалось показать содержимое."
          action={
            <Button size="small" onClick={() => setAttempt((n) => n + 1)}>
              Повторить
            </Button>
          }
        />
      ) : content ? (
        <PreviewBody canDownload={canDownload} name={file.name} inTab={inTab} content={content} />
      ) : inTab ? (
        'Загрузка предпросмотра…'
      ) : (
        <Spin aria-label="Загрузка предпросмотра" />
      )}
    </Space>
  );
  if (inTab)
    return (
      <>
        <header>
          <strong>{file.name}</strong>
          {canDownload && (
            <button disabled={downloading} onClick={download}>
              Скачать
            </button>
          )}
          <button onClick={onClose}>Закрыть</button>
        </header>
        {body}
      </>
    );
  return (
    <Modal
      open
      title={<span style={{ display: 'block', paddingInlineEnd: 24, overflowWrap: 'anywhere' }}>{file.name}</span>}
      width={1000}
      onCancel={close}
      footer={
        <Space wrap>
          {onOpenTab && <Button onClick={onOpenTab}>Открыть в новой вкладке</Button>}
          {onRename && <Button onClick={onRename}>Переименовать</Button>}
          {canDownload && (
            <Button loading={downloading} onClick={download}>
              Скачать
            </Button>
          )}
          <Button onClick={close}>Закрыть</Button>
        </Space>
      }
    >
      {body}
    </Modal>
  );
}
