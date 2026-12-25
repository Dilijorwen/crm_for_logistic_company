/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React, { useEffect, useState } from 'react';
import { Alert, Empty, Select, Space } from 'antd';
import type { PreviewContent } from './readFilePreview';

export function PreviewBody({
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
