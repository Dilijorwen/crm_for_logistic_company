/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React, { useEffect, useState } from 'react';
import { Alert, Button, Pagination, Space } from 'antd';
import { catalogPageSize, getDocumentErrorText } from '../../../entities/process-document';
import type { CatalogItem, CatalogQuery, DocumentsCatalogApi } from '../../../entities/process-document';
import { DocumentsList, type ExtraDocumentFolder } from './DocumentsList';
import { DocumentCatalogContext } from './DocumentCatalogContext';
import { DocumentBrowser } from './DocumentBrowser';

interface CatalogActions {
  open?: (item: CatalogItem) => void;
  renderChildren?: (item: CatalogItem) => React.ReactNode;
  initiallyExpanded?: (item: CatalogItem) => boolean;
  shareFile?: (file: CatalogItem) => (() => void) | undefined;
  fileList?: boolean;
  download?: (item: CatalogItem) => void;
  folderSize?: (item: CatalogItem) => number | undefined;
  editAccess?: (item: CatalogItem) => void;
  extraFolders?: ExtraDocumentFolder[];
}

export function CatalogRows({
  rows,
  open,
  renderChildren,
  initiallyExpanded,
  shareFile,
  fileList,
  loading,
  download,
  folderSize,
  editAccess,
  extraFolders,
}: CatalogActions & { rows: CatalogItem[]; loading?: boolean }) {
  const items = new Map(rows.map((item) => [item.id, item]));
  function folderAction<T>(action?: (item: CatalogItem) => T) {
    return (
      action &&
      ((folder: Pick<CatalogItem, 'id'>) => {
        const item = items.get(folder.id);
        if (item) return action(item);
      })
    );
  }
  return (
    <DocumentBrowser>
      <DocumentsList
        files={fileList ? rows : []}
        loading={loading}
        extraFolders={extraFolders}
        shareFile={shareFile}
        previewFile={open}
        downloadFile={download}
        folderNavigation={
          fileList
            ? undefined
            : {
                folders: rows.map((row) => ({
                  ...row,
                  author: 'Система',
                  file_size: folderSize?.(row) ?? row.file_size,
                })),
                downloadFolder: folderAction(download),
                editAccess: folderAction(editAccess),
                renderChildren: folderAction(renderChildren),
                initiallyExpanded:
                  initiallyExpanded &&
                  ((folder) => {
                    const item = items.get(folder.id);
                    return !!item && initiallyExpanded(item);
                  }),
                folderId: null,
                breadcrumbs: [],
                setFolderId:
                  open &&
                  ((id) => {
                    const row = id == null ? undefined : items.get(id);
                    if (row) open(row);
                  }),
              }
        }
      />
    </DocumentBrowser>
  );
}

export function DocumentsCatalogList({
  api,
  query,
  ...actions
}: CatalogActions & {
  api: DocumentsCatalogApi;
  query: CatalogQuery;
}) {
  const { initialRowId, filesRevision } = React.useContext(DocumentCatalogContext) ?? {};
  const [selectedPage, setPage] = useState<number>();
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{
    rows: CatalogItem[];
    total: number;
    incomplete?: boolean;
    page: number;
    query: string;
  }>();
  const [error, setError] = useState<string>();
  const queryKey = JSON.stringify(query);
  const isPermitGroup = query.kind === 'permitAttachments';
  const requestPage = isPermitGroup ? 1 : selectedPage;

  useEffect(() => {
    let current = true;
    setError(undefined);
    const parsed = JSON.parse(queryKey) as CatalogQuery;
    async function readPage() {
      if (parsed.kind === 'permitAttachments') {
        const data = await api.listPermitAttachments(parsed.companyId, parsed.permitIds);
        const index = data.rows.findIndex(({ id }) => String(id) === initialRowId);
        return { ...data, page: Math.floor(Math.max(index, 0) / catalogPageSize) + 1 };
      }
      let page = requestPage ?? 1;
      let data = await api.list(parsed, page);
      // В результатах поиска есть ID договора или файла, но нет номера его страницы.
      while (
        current &&
        !requestPage &&
        initialRowId &&
        data.rows.length &&
        page * catalogPageSize < data.total &&
        !data.rows.some(({ id }) => String(id) === initialRowId)
      ) {
        data = await api.list(parsed, ++page);
      }
      return { ...data, page };
    }
    readPage()
      .then((data) => {
        if (current) setResult({ ...data, query: queryKey });
      })
      .catch((reason) => {
        if (current) setError(getDocumentErrorText(reason, 'Не удалось открыть папку.'));
      });
    return () => {
      current = false;
    };
  }, [api, queryKey, requestPage, attempt, initialRowId, filesRevision]);

  if (error)
    return (
      <Alert
        showIcon
        type="error"
        message={error}
        action={<Button onClick={() => setAttempt((previous) => previous + 1)}>Повторить</Button>}
      />
    );

  const page = selectedPage ?? result?.page ?? 1;
  const loaded = result?.query === queryKey && (isPermitGroup || result?.page === page);
  const rows = loaded ? result.rows : [];
  const pageRows = isPermitGroup ? rows.slice((page - 1) * catalogPageSize, page * catalogPageSize) : rows;
  return (
    <Space className="company-catalog-list" direction="vertical" style={{ width: '100%' }}>
      {result?.incomplete && (
        <Alert
          type="warning"
          showIcon
          message="Часть вложений недоступна. Показаны полученные файлы."
          action={
            <Button
              onClick={() => {
                setPage(1);
                setAttempt((previous) => previous + 1);
              }}
            >
              Повторить
            </Button>
          }
        />
      )}
      <CatalogRows rows={pageRows} loading={!loaded} {...actions} />
      {result && result.total > catalogPageSize ? (
        <Pagination
          size="small"
          current={page}
          pageSize={catalogPageSize}
          total={result.total}
          showSizeChanger={false}
          onChange={setPage}
        />
      ) : null}
    </Space>
  );
}
