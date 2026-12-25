/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { useDocumentSharing } from './useDocumentSharing';
import React, { useEffect, useState } from 'react';
import { useAPIClient } from '@nocobase/client';
import { Alert, Button, Input, Space, Typography } from 'antd';
import { SearchOutlined } from '@ant-design/icons';
import {
  catalogNodeTitle,
  catalogSearchMaxLength,
  catalogSearchMinLength,
  type CatalogItem,
  type CatalogSearchHit,
  type CatalogSearchRequest,
} from '../../../../contracts/documentCatalog';
import {
  type DocumentsCatalogApi,
  getDocumentErrorText,
  ProcessDocumentsApi,
  catalogAttachmentTarget,
  processDocumentTarget,
  recordAttachmentTarget,
} from '../../../entities/process-document';
import { CompanySearchResults, archiveHitPath } from './CompanySearchResults';
import { DocumentsList } from './DocumentsList';
import {
  openDocumentTab,
  DocumentPreviewDialog,
  downloadWithFeedback,
  type DocumentPreviewTarget,
} from './DocumentPreviewDialog';
import { blockClass, useDocumentsTheme } from './styles';

export { searchLocation } from '../model/useCatalogSearchNavigation';

export function CatalogSearchInput({
  value,
  onChange,
  placeholder,
  width,
  disabled,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  width: number;
  disabled?: boolean;
}) {
  return (
    <Input
      prefix={<SearchOutlined aria-hidden="true" />}
      aria-label="Поиск по файлам"
      placeholder={placeholder}
      value={value}
      disabled={disabled}
      style={{ width, maxWidth: '100%' }}
      maxLength={catalogSearchMaxLength}
      allowClear
      onChange={(event) => onChange(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          onChange('');
        }
      }}
    />
  );
}

interface CatalogSearchProps {
  companies?: CatalogItem[];
  api: ProcessDocumentsApi;
  catalog: DocumentsCatalogApi;
  request: CatalogSearchRequest;
  isVirtual: boolean;
  openFolder: (file: CatalogSearchHit) => void;
  openArchive?: (path: string[]) => void;
}

export function CatalogFileSearchResults(props: CatalogSearchProps) {
  if (props.request.query.length < catalogSearchMinLength) {
    return <Typography.Text type="secondary">Введите хотя бы {catalogSearchMinLength} символа.</Typography.Text>;
  }
  return <SearchResults {...props} />;
}

function SearchResults({ companies, api, catalog, request, isVirtual, openFolder, openArchive }: CatalogSearchProps) {
  const client = useAPIClient();
  const style = useDocumentsTheme();
  const [results, setResults] = useState<CatalogSearchHit[]>([]);
  const [cursor, setCursor] = useState<string>();
  const [next, setNext] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const [loading, setLoading] = useState(!isVirtual);
  const [error, setError] = useState<string>();
  const [preview, setPreview] = useState<DocumentPreviewTarget>();
  const requestKey = JSON.stringify(request);

  useEffect(() => {
    if (isVirtual) return;
    const controller = new AbortController();
    async function load() {
      try {
        const result = await api.search(
          { ...(JSON.parse(requestKey) as CatalogSearchRequest), cursor },
          controller.signal,
        );
        if (controller.signal.aborted) return;
        setResults((previous) => (cursor ? [...previous, ...result.rows] : result.rows));
        setNext(result.next);
      } catch (reason) {
        if (!controller.signal.aborted) setError(getDocumentErrorText(reason, 'Не удалось выполнить поиск.'));
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    const timer = setTimeout(load, cursor ? 0 : 280);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [api, requestKey, cursor, attempt, isVirtual]);

  function target(file: CatalogSearchHit): DocumentPreviewTarget {
    if (file.target.kind !== 'attachment') return processDocumentTarget(client, file);
    const { collection, ownerId: recordId } = file.target;
    if (collection === 'permit_documents' && request.path[0] === 'permit:' + recordId) {
      return recordAttachmentTarget(client, file, { collection, recordId });
    }
    const node = file.nodes.find((entry) => 'company' in entry && entry.company);
    const companyId = node && 'company' in node ? node.company?.id : undefined;
    return catalogAttachmentTarget(client, catalog, file, { collection, recordId, companyId });
  }

  function previewFile(file: CatalogSearchHit) {
    if (file.target.kind === 'folder') return openFolder(file);
    const source = target(file);
    if (!openDocumentTab(source)) setPreview(source);
  }
  async function downloadFile(file: CatalogSearchHit) {
    if (file.target.kind !== 'folder') await downloadWithFeedback(target(file));
  }

  const sharing = useDocumentSharing(target);
  const folders = results.filter((file) => file.target.kind === 'folder');
  const byId = new Map(folders.map((file) => [file.id, file]));
  return (
    <Space direction="vertical" style={{ width: '100%' }}>
      {error && (
        <Alert
          showIcon
          type="error"
          message={error}
          action={
            <Button
              onClick={() => {
                setError(undefined);
                setLoading(true);
                setAttempt(attempt + 1);
              }}
            >
              Повторить
            </Button>
          }
        />
      )}
      {sharing.dialog}
      {companies ? (
        <CompanySearchResults
          companies={companies}
          query={request.query}
          results={results}
          loading={loading}
          incomplete={!!next || !!error}
          openFolder={openFolder}
          openArchive={openArchive}
          shareFile={sharing.action}
          previewFile={previewFile}
          downloadFile={downloadFile}
        />
      ) : (
        (!error || results.length > 0) && (
          <div className={blockClass} style={style} aria-busy={loading}>
            <DocumentsList
              allowDraftDrop={false}
              files={results.filter((file) => file.target.kind !== 'folder')}
              folderNavigation={{
                folders,
                folderId: null,
                breadcrumbs: [],
                setFolderId: (id) => {
                  const folder = byId.get(String(id));
                  if (folder) openFolder(folder);
                },
                downloadFolder:
                  openArchive &&
                  (({ id }) => {
                    const folder = byId.get(String(id));
                    if (folder) openArchive(archiveHitPath(folder));
                  }),
              }}
              fileKey={(file) => `${file.target.kind}:${file.id}`}
              loading={loading}
              emptyDescription={next ? 'В этой части выдачи нет доступных файлов' : 'Файлы не найдены'}
              shareFile={sharing.action}
              previewFile={previewFile}
              downloadFile={downloadFile}
              fileLocations={{
                folderLabel: ({ id }) => {
                  const folder = byId.get(String(id));
                  return folder
                    ? [
                        ...folder.nodes.map(catalogNodeTitle),
                        ...folder.folders.slice(0, -1).map(({ title }) => title),
                      ].join(' / ')
                    : '';
                },
                label: (file) =>
                  [...file.nodes.map(catalogNodeTitle), ...file.folders.map(({ title }) => title)].join(' / '),
                open: openFolder,
              }}
            />
          </div>
        )
      )}
      {next && !error && (
        <Button
          loading={loading}
          onClick={() => {
            setLoading(true);
            setCursor(next);
          }}
        >
          {results.length ? 'Показать ещё' : 'Продолжить поиск'}
        </Button>
      )}
      {preview && <DocumentPreviewDialog file={preview} onClose={() => setPreview(undefined)} />}
    </Space>
  );
}
