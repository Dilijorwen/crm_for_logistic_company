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
import { blockClass, useDocumentsTheme } from './styles';

type ExtraCatalogFolder = ExtraDocumentFolder;

export function CatalogRows({
  rows,
  open,
  fileList,
  loading,
  download,
  folderSize,
  editAccess,
  extraFolders,
}: {
  rows: CatalogItem[];
  open: (item: CatalogItem) => void;
  fileList?: boolean;
  loading?: boolean;
  download?: (item: CatalogItem) => void;
  folderSize?: (item: CatalogItem) => number | undefined;
  editAccess?: (item: CatalogItem) => void;
  extraFolders?: ExtraCatalogFolder[];
}) {
  const style = useDocumentsTheme();
  function folderAction(action?: (item: CatalogItem) => void) {
    return (
      action &&
      ((folder: Pick<CatalogItem, 'id'>) => {
        const item = rows.find((row) => row.id === folder.id);
        if (item) action(item);
      })
    );
  }
  return (
    <div className={blockClass} style={style}>
      <DocumentsList
        files={fileList ? rows : []}
        loading={loading}
        extraFolders={extraFolders}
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
                folderId: null,
                breadcrumbs: [],
                setFolderId: (id) => {
                  const row = rows.find((item) => item.id === id);
                  if (row) open(row);
                },
              }
        }
      />
    </div>
  );
}

export function DocumentsCatalogList({
  api,
  query,
  open,
  fileList = false,
  download,
  folderSize,
  editAccess,
  extraFolders,
}: {
  api: DocumentsCatalogApi;
  query: CatalogQuery;
  open: (item: CatalogItem) => void;
  fileList?: boolean;
  download?: (item: CatalogItem) => void;
  folderSize?: (item: CatalogItem) => number | undefined;
  editAccess?: (item: CatalogItem) => void;
  extraFolders?: ExtraCatalogFolder[];
}) {
  const [page, setPage] = useState(1);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ rows: CatalogItem[]; total: number; incomplete?: boolean }>();
  const [error, setError] = useState<string>();
  const queryKey = JSON.stringify(query);
  const isPermitGroup = query.kind === 'permitAttachments';
  const requestPage = isPermitGroup ? 1 : page;

  useEffect(() => {
    let current = true;
    setResult(undefined);
    setError(undefined);
    const parsed = JSON.parse(queryKey) as CatalogQuery;
    const request =
      parsed.kind === 'permitAttachments'
        ? api.listPermitAttachments(parsed.companyId, parsed.permitIds)
        : api.list(parsed, requestPage);
    request
      .then((data) => {
        if (current) setResult(data);
      })
      .catch((reason) => {
        if (current) setError(getDocumentErrorText(reason, 'Не удалось открыть папку.'));
      });
    return () => {
      current = false;
    };
  }, [api, queryKey, requestPage, attempt]);

  if (error)
    return (
      <Alert
        showIcon
        type="error"
        message={error}
        action={<Button onClick={() => setAttempt((previous) => previous + 1)}>Повторить</Button>}
      />
    );

  const rows = result?.rows ?? [];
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
      <CatalogRows
        rows={pageRows}
        extraFolders={extraFolders}
        open={open}
        editAccess={editAccess}
        fileList={fileList}
        loading={!result}
        folderSize={folderSize}
        download={download}
      />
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
