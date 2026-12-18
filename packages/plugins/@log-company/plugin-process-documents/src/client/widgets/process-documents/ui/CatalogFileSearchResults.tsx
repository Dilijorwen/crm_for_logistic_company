/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React, { useEffect, useState } from 'react';
import { useAPIClient } from '@nocobase/client';
import { Alert, Button, Space, message } from 'antd';
import {
  catalogNodeTitle,
  catalogNodeKey,
  type CatalogNode,
  type CatalogFolder,
  type CatalogItem,
  type CatalogSearchHit,
  type CatalogSearchRequest,
} from '../../../../contracts/documentCatalog';
import {
  type DocumentsCatalogApi,
  getDocumentErrorText,
  ProcessDocumentsApi,
  RecordAttachmentsApi,
} from '../../../entities/process-document';
import { CompanySearchResults, archiveHitPath } from './CompanySearchResults';
import { DocumentsList } from './DocumentsList';
import {
  openDocumentTab,
  DocumentPreviewDialog,
  downloadDocument,
  documentActions,
  type DocumentPreviewTarget,
} from './DocumentPreviewDialog';
import { blockClass, useDocumentsTheme } from './styles';

export async function searchLocation(api: DocumentsCatalogApi, root: CatalogNode, file: CatalogSearchHit) {
  const index = file.nodes.findIndex((entry) => catalogNodeKey(entry) === catalogNodeKey(root));
  if (index < 0) throw new Error('Папка не относится к текущему разделу.');
  const trail = file.nodes.slice(index + 1);
  let groups: CatalogFolder[] | undefined;
  for (const [position, entry] of trail.entries()) {
    if (entry.type !== 'runGroup' && entry.type !== 'permitGroup') continue;
    groups ??= await api.folders(entry.type === 'runGroup' ? 'runs' : 'permits', entry.company.id);
    const folder = groups.find(({ id }) => id === entry.folder.id);
    if (!folder) throw new Error('Папка была перемещена или недоступна.');
    trail[position] = { ...entry, folder };
    groups = folder.children ?? [];
  }
  return { path: [root, ...trail], folderId: file.folders.at(-1)?.id };
}

export function CatalogFileSearchResults({
  companies,
  api,
  catalog,
  request,
  isVirtual,
  openFolder,
  openArchive,
}: {
  companies?: CatalogItem[];
  api: ProcessDocumentsApi;
  catalog: DocumentsCatalogApi;
  request: CatalogSearchRequest;
  isVirtual: boolean;
  openFolder: (file: CatalogSearchHit) => void;
  openArchive?: (path: string[]) => void;
}) {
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
    if (file.target.kind === 'attachment') {
      const { collection, ownerId } = file.target;
      if (collection === 'permit_documents' && request.path[0] === `permit:${ownerId}`) {
        const attachments = new RecordAttachmentsApi(client, collection, ownerId, 'documents', true, 'main');
        return {
          ...documentActions(client, file, { collection, recordId: ownerId, attachmentId: file.id }),
          name: file.title,
          size: file.file_size,
          load: (signal) => attachments.open(file.id, signal),
        };
      }
      const node = file.nodes.find((entry) => 'company' in entry && entry.company);
      const companyId = node && 'company' in node ? node.company?.id : undefined;
      return {
        ...documentActions(client, file, {
          collection,
          recordId: ownerId,
          attachmentId: file.id,
          companyId,
        }),
        name: file.title,
        size: file.file_size,
        load: async (signal) => {
          if (companyId === undefined) throw new Error('Не удалось определить компанию документа.');
          if (collection === 'contracts')
            return catalog.openCatalogAttachment({ companyId, contractId: ownerId }, file.id, signal);
          return catalog.openPermitCatalogFile(companyId, ownerId, file.id, signal);
        },
      };
    }
    return {
      ...documentActions(client, file, { documentId: file.id }),
      name: file.title,
      size: file.file_size,
      load: async (signal) => {
        const response = await client.request<Blob>({
          url: 'processDocuments:download',
          method: 'get',
          params: { documentId: file.id },
          responseType: 'blob',
          signal,
        });
        return response.data;
      },
    };
  }

  function previewFile(file: CatalogSearchHit) {
    if (file.target.kind === 'folder') return openFolder(file);
    const source = target(file);
    if (source && !openDocumentTab(source)) setPreview(source);
  }
  async function downloadFile(file: CatalogSearchHit) {
    if (file.target.kind === 'folder') return;
    try {
      await downloadDocument(target(file));
    } catch (reason) {
      message.error(getDocumentErrorText(reason, 'Не удалось скачать документ.'));
    }
  }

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
      {companies ? (
        <CompanySearchResults
          companies={companies}
          query={request.query}
          results={results}
          loading={loading}
          incomplete={!!next || !!error}
          openFolder={openFolder}
          openArchive={openArchive}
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
