/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { APIClient } from '@nocobase/client';
import type { ProtectedPreview } from '../../../../contracts/protectedPreview';
import { Alert, Button, Empty, Modal, Select, Space, Spin, message } from 'antd';
import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { DocumentArchiveApi, type DocumentDownloadSource } from '../../../entities/process-document';
import {
  canPreviewDocument,
  previewSizeLimit,
  readDocumentPreview,
  type PreviewContent,
} from '../model/documentPreview';

export interface DocumentPreviewTarget {
  name: string;
  size?: number;
  load(signal?: AbortSignal): Promise<Blob>;
  download?: (failed: (text: string) => void) => Promise<void>;
  protectedPreview?: (signal: AbortSignal) => Promise<ProtectedPreview>;
}

type PreviewSource =
  | { documentId: string | number; draftToken?: string }
  | { collection: string; recordId: string | number; attachmentId: string | number; companyId?: string | number };

function downloadSource(source: PreviewSource): DocumentDownloadSource | undefined {
  if ('documentId' in source) return { source: 'document', ...source };
  const { collection, recordId, attachmentId, companyId } = source;
  if (companyId != null && collection === 'permit_documents')
    return { source: 'permit', companyId, permitId: recordId, attachmentId };
  if (companyId != null && collection === 'contracts')
    return { source: 'contract', companyId, contractId: recordId, attachmentId };
  if (['permit_documents', 'contracts', 'our_companies'].includes(collection))
    return { source: 'attachment', collection, recordId, attachmentId };
}

export function documentActions(
  client: APIClient,
  file: { canDownload?: boolean },
  source: PreviewSource,
  native = true,
): Pick<DocumentPreviewTarget, 'download' | 'protectedPreview'> {
  if (file.canDownload === false)
    return {
      protectedPreview: async (signal: AbortSignal) => {
        const { data } = await client.request<{ data: ProtectedPreview }>({
          url: 'processDocuments:preview',
          method: 'post',
          data: source,
          signal,
        });
        return data.data;
      },
    };
  const request = native && downloadSource(source);
  return request ? { download: (failed) => new DocumentArchiveApi(client).downloadFile(request, failed) } : {};
}

export async function downloadDocument(
  file: DocumentPreviewTarget,
  failed = (text: string) => {
    message.error(text);
  },
) {
  if (file.protectedPreview) return;
  if (file.download) return file.download(failed);
  // Custom attachment fields use their own NocoBase reader.
  const blob = await file.load();
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

export function openDocumentTab(file: DocumentPreviewTarget) {
  const tab = window.open('about:blank', '_blank');
  if (!tab) return false;
  tab.opener = null;
  tab.document.title = file.name;
  tab.document.documentElement.lang = 'ru';
  const style = tab.document.createElement('style');
  style.textContent =
    ':root{color-scheme:light dark;font:15px system-ui}body{margin:16px}header{display:flex;align-items:center;gap:12px;margin-bottom:16px}strong{flex:1;overflow-wrap:anywhere}button,select{font:inherit;padding:5px 12px}table{border-collapse:collapse}td{border:1px solid GrayText;padding:4px 8px;white-space:pre-wrap}object{height:calc(100vh - 100px)!important}';
  tab.document.head.append(style);
  const root = createRoot(tab.document.body.appendChild(tab.document.createElement('main')));
  tab.addEventListener('pagehide', () => root.unmount(), { once: true });
  root.render(<DocumentPreviewDialog file={file} onClose={() => tab.close()} inTab />);
  return true;
}

export function DocumentPreviewDialog({
  file,
  onClose,
  onRename,
  inTab = false,
}: {
  file: DocumentPreviewTarget;
  onClose(): void;
  onRename?(): void;
  inTab?: boolean;
}) {
  const [content, setContent] = useState<PreviewContent>();
  const canDownload = !file.protectedPreview;
  const [error, setError] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [downloadFailed, setDownloadFailed] = useState(false);
  const canPreview = canPreviewDocument(file.name);
  const previewTooLarge =
    canPreview && file.size !== undefined && file.size > (canDownload ? previewSizeLimit(file.name) : 20 * 1024 * 1024);
  useEffect(() => {
    if (previewTooLarge) return;
    if (!canPreview) {
      setContent({ kind: 'unsupported' });
      return;
    }
    const controller = new AbortController();
    async function load() {
      try {
        if (file.protectedPreview) {
          const preview = await file.protectedPreview(controller.signal);
          if (!controller.signal.aborted) setContent(preview);
          return;
        }
        const data = await file.load(controller.signal);
        if (controller.signal.aborted) return;
        const preview = await readDocumentPreview(file.name, data);
        if (!controller.signal.aborted) setContent(preview);
      } catch {
        if (!controller.signal.aborted) setError(true);
      }
    }
    load();
    return () => controller.abort();
  }, [canPreview, file, previewTooLarge]);

  async function download() {
    if (!canDownload) return;
    setDownloading(true);
    setDownloadFailed(false);
    try {
      await downloadDocument(file, () => setDownloadFailed(true));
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
        <Alert type="warning" showIcon message="Не удалось показать содержимое." />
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
      title={file.name}
      width={1000}
      onCancel={onClose}
      footer={
        <Space>
          {onRename && <Button onClick={onRename}>Переименовать</Button>}
          {canDownload && (
            <Button loading={downloading} onClick={download}>
              Скачать
            </Button>
          )}
          <Button onClick={onClose}>Закрыть</Button>
        </Space>
      }
    >
      {body}
    </Modal>
  );
}

function PreviewBody({
  name,
  content,
  inTab,
  canDownload,
}: {
  canDownload: boolean;
  name: string;
  content: PreviewContent;
  inTab: boolean;
}) {
  if (content.kind === 'pages')
    return (
      <div style={{ maxHeight: inTab ? undefined : '65vh', overflow: 'auto' }}>
        {content.pages.map((url, i) => (
          <img
            key={i}
            alt={name + ' · Страница ' + (i + 1)}
            src={url}
            style={{ display: 'block', margin: '0 auto 10px', maxWidth: '100%' }}
          />
        ))}
        {content.limited && <Alert type="info" message="Показаны первые 12 страниц." />}
      </div>
    );
  if (content.kind === 'media') return <MediaPreview name={name} content={content} />;
  if (content.kind === 'table') return <SpreadsheetPreview sheets={content.sheets} inTab={inTab} />;
  if (content.kind === 'unsupported') {
    return (
      <Alert
        type="info"
        showIcon
        message={
          canDownload
            ? 'Для этого формата нет предпросмотра. Файл можно скачать.'
            : 'Для этого формата нет предпросмотра.'
        }
      />
    );
  }
  return (
    <>
      {content.limited && <Alert type="info" message="Показана часть файла." />}
      {content.text ? (
        <pre
          style={{ margin: 0, maxHeight: '65vh', overflow: 'auto', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}
        >
          {content.text}
        </pre>
      ) : (
        <Empty description="Нет текста для предпросмотра" />
      )}
    </>
  );
}

function MediaPreview({ name, content }: { name: string; content: Extract<PreviewContent, { kind: 'media' }> }) {
  const [url, setUrl] = useState<string>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const source = URL.createObjectURL(content.blob);
    setUrl(source);
    return () => URL.revokeObjectURL(source);
  }, [content.blob]);
  if (!url) return null;
  if (failed) return <Alert type="info" message="Браузер не смог открыть файл. Попробуйте скачать его." />;
  const onError = () => setFailed(true);
  if (content.mime.startsWith('image/')) {
    return <img src={url} alt={name} onError={onError} style={{ maxWidth: '100%', maxHeight: '65vh' }} />;
  }
  if (content.mime.startsWith('audio/')) return <audio aria-label={name} src={url} controls onError={onError} />;
  if (content.mime.startsWith('video/')) {
    return (
      <video aria-label={name} src={url} controls onError={onError} style={{ maxWidth: '100%', maxHeight: '65vh' }} />
    );
  }
  return (
    <object aria-label={name} data={url} type="application/pdf" style={{ width: '100%', height: '65vh' }}>
      Браузер не поддерживает просмотр PDF. Файл можно скачать.
    </object>
  );
}

function SpreadsheetPreview({
  sheets,
  inTab,
}: {
  inTab: boolean;
  sheets: Extract<PreviewContent, { kind: 'table' }>['sheets'];
}) {
  const [index, setIndex] = useState(0);
  const sheet = sheets[index];
  return (
    <Space direction="vertical" style={{ width: '100%' }}>
      {sheets.length > 1 && inTab && (
        <select aria-label="Лист Excel" value={index} onChange={(event) => setIndex(Number(event.target.value))}>
          {sheets.map((entry, i) => (
            <option key={i} value={i}>
              {entry.name}
            </option>
          ))}
        </select>
      )}
      {sheets.length > 1 && !inTab && (
        <Select
          aria-label="Лист Excel"
          value={index}
          onChange={setIndex}
          options={sheets.map(({ name }, index) => ({ value: index, label: name }))}
        />
      )}
      {sheet?.limited && <Alert type="info" message="Показана часть листа." />}
      {sheet?.rows.length ? (
        <div style={{ overflow: 'auto', maxHeight: '60vh' }}>
          <table className="ant-table" aria-label={sheet.name}>
            <tbody className="ant-table-tbody">
              {sheet.rows.map((row, rowIndex) => (
                <tr key={rowIndex} className="ant-table-row">
                  {row.map((cell, colIndex) => (
                    <td key={colIndex} className="ant-table-cell">
                      {cell}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty description="На листе нет данных" />
      )}
    </Space>
  );
}
