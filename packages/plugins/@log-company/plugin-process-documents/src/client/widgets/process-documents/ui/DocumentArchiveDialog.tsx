/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useAPIClient } from '@nocobase/client';
import { DownloadOutlined, FileOutlined, FolderOutlined, LockOutlined } from '@ant-design/icons';
import { Alert, Button, Checkbox, Flex, Modal, Spin, Tree, Typography, message } from 'antd';
import type { ArchiveContents } from '../../../../contracts/documentArchive';
import { DocumentArchiveApi, getDocumentErrorText } from '../../../entities/process-document';
import { appendArchivePage, archiveSelection, type ArchiveBranch } from '../model/archiveSelection';
import { formatSize } from '../model/uploadSelection';

export function useDocumentArchive() {
  const [path, setPath] = useState<string[]>();
  return {
    open: setPath,
    dialog: path ? (
      <DocumentArchiveDialog key={JSON.stringify(path)} path={path} close={() => setPath(undefined)} />
    ) : null,
  };
}

interface ArchiveTreeItem {
  key: string;
  title: React.ReactNode;
  disabled?: boolean;
  checkable?: boolean;
  children?: ArchiveTreeItem[];
}

function archiveTree(root: ArchiveBranch, more: (branch: ArchiveBranch) => React.ReactNode) {
  function rows(branch: ArchiveBranch): ArchiveTreeItem[] {
    const children = branch.children.map(item);
    if (branch.node.next != null)
      children.push({
        key: 'next-' + branch.node.id,
        title: more(branch),
        checkable: false,
      });
    return children;
  }
  function item(branch: ArchiveBranch): ArchiveTreeItem {
    const { node, all } = branch;
    const file = node.kind === 'file';
    const allowed = all.available;
    const detail = node.unavailable ? (
      allowed ? (
        'Часть файлов недоступна'
      ) : (
        'Недоступно в хранилище'
      )
    ) : node.empty ? (
      'Пустая папка'
    ) : !allowed ? (
      <>
        <LockOutlined aria-hidden="true" /> Нет права на скачивание
      </>
    ) : file ? (
      node.size == null ? (
        '—'
      ) : (
        formatSize(node.size)
      )
    ) : !branch.children.length && node.next == null ? (
      'Пустая папка'
    ) : all.blocked ? (
      'Доступно ' + allowed + ' из ' + (allowed + all.blocked)
    ) : (
      'Доступно ' + allowed
    );
    return {
      key: node.id,
      disabled: !allowed,
      children: rows(branch),
      title: (
        <Flex gap={8} justify="space-between" align="center">
          <Typography.Text ellipsis={{ tooltip: node.title }} disabled={!allowed} style={{ minWidth: 0 }}>
            {file ? <FileOutlined aria-hidden="true" /> : <FolderOutlined aria-hidden="true" />} {node.title}
          </Typography.Text>
          <Typography.Text
            type={allowed && all.blocked ? 'warning' : 'secondary'}
            style={{ whiteSpace: 'nowrap', fontSize: 12 }}
          >
            {detail}
          </Typography.Text>
        </Flex>
      ),
    };
  }
  return root.children.length || root.node.next != null ? rows(root) : [item(root)];
}

export function DocumentArchiveDialog({ path, close }: { path: string[]; close: () => void }) {
  const client = useAPIClient();
  const api = useMemo(() => new DocumentArchiveApi(client), [client]);
  const [review, setReview] = useState<ArchiveContents>();
  const [overrides, setOverrides] = useState(new Map<string, boolean>());
  const [error, setError] = useState<string>();
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [loadingPage, setLoadingPage] = useState<string>();
  const pending = useRef<AbortController>();

  useEffect(() => {
    const controller = new AbortController();
    setError(undefined);
    setReview(undefined);
    setLoadingPage(undefined);
    api
      .contents({ path }, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        setReview(result);
        setOverrides(new Map([[result.root.id, true]]));
      })
      .catch((cause) => {
        if (!controller.signal.aborted) setError(getDocumentErrorText(cause, 'Не удалось получить состав папки.'));
      });
    return () => {
      controller.abort();
      pending.current?.abort();
      pending.current = undefined;
    };
  }, [path, api, revision]);

  const selection = useMemo(() => review && archiveSelection(review.root, path, overrides), [review, path, overrides]);
  const tree = selection?.tree;
  const count = tree?.chosen.available ?? 0;

  async function loadPage(branch: ArchiveBranch) {
    if (pending.current || branch.node.next == null) return;
    const controller = new AbortController();
    pending.current = controller;
    setLoadingPage(branch.node.id);
    setError(undefined);
    try {
      const page = await api.contents(
        { path: branch.path, offset: branch.node.next, snapshot: review?.snapshot },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      if (page.root.id !== branch.node.id) throw new Error('Содержимое папки изменилось. Обновите список.');
      setReview((old) => old && { ...old, root: appendArchivePage(old.root, page.root) });
    } catch (cause) {
      if (!controller.signal.aborted) setError(getDocumentErrorText(cause, 'Не удалось загрузить список.'));
    } finally {
      if (!controller.signal.aborted) {
        pending.current = undefined;
        setLoadingPage(undefined);
      }
    }
  }

  async function download() {
    if (!review || pending.current || !count) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError(undefined);
    try {
      const selected: string[] = [];
      const excluded: string[] = [];
      overrides.forEach((value, id) => (value ? selected : excluded).push(id));
      await api.download(
        { path, selected, excluded, rootId: review.root.id, snapshot: review.snapshot },
        controller.signal,
        (text) => message.error(text),
        (text) => message.warning(text, 8),
      );
      if (!controller.signal.aborted) close();
    } catch (cause) {
      if (!controller.signal.aborted) setError(getDocumentErrorText(cause, 'Не удалось скачать архив.'));
    } finally {
      if (!controller.signal.aborted) {
        pending.current = undefined;
        setBusy(false);
      }
    }
  }

  return (
    <Modal
      open
      width={640}
      title="Скачать"
      onCancel={close}
      cancelText="Отмена"
      okText="Скачать"
      onOk={download}
      confirmLoading={busy}
      okButtonProps={{ disabled: !count || !!loadingPage, icon: <DownloadOutlined aria-hidden="true" /> }}
    >
      <Flex vertical gap={12}>
        {error && (
          <Alert
            type="error"
            message={error}
            action={
              <Button size="small" onClick={() => setRevision(revision + 1)}>
                Обновить
              </Button>
            }
          />
        )}
        {!review && !error && <Spin aria-label="Получаем список файлов" />}
        {review && selection && tree && (
          <>
            <Typography.Text strong style={{ overflowWrap: 'anywhere' }}>
              {review.root.title}
            </Typography.Text>
            {review.root.unavailable && !!review.root.children?.length && (
              <Alert type="warning" message="Часть содержимого папки недоступна в хранилище." showIcon />
            )}
            <Flex justify="space-between">
              <Checkbox
                disabled={busy || !tree.all.available}
                checked={!!count && count === tree.all.available}
                indeterminate={!!count && count < tree.all.available}
                onChange={(event) => setOverrides(event.target.checked ? new Map([[review.root.id, true]]) : new Map())}
              >
                Все доступные файлы
              </Checkbox>
              <Typography.Text type="secondary">
                {count} из {tree.all.available}
              </Typography.Text>
            </Flex>
            <Tree
              checkable
              checkStrictly
              blockNode
              selectable={false}
              disabled={busy}
              height={320}
              treeData={archiveTree(tree, (branch) => (
                <Button
                  size="small"
                  type="link"
                  loading={loadingPage === branch.node.id}
                  disabled={busy || !!loadingPage}
                  onClick={(event) => {
                    event.stopPropagation();
                    loadPage(branch);
                  }}
                >
                  {branch.node.next ? 'Показать ещё' : 'Показать содержимое'}
                </Button>
              ))}
              onExpand={(_, info) => {
                if (!info.expanded || loadingPage) return;
                const branch = selection.branches.get(String(info.node.key));
                if (branch?.node.next === 0) loadPage(branch);
              }}
              checkedKeys={selection.checkedKeys}
              onCheck={(_, info) => setOverrides(selection.toggle(String(info.node.key), info.checked))}
            />
            <Flex justify="space-between" gap={8} wrap>
              <Typography.Text strong style={{ overflowWrap: 'anywhere' }}>
                {review.filename}
              </Typography.Text>
              <Typography.Text type="secondary">
                Файлов выбрано {tree.chosen.files}
                {!tree.chosen.unknownSizes && ' · ' + formatSize(tree.chosen.bytes) + ' до сжатия'}
              </Typography.Text>
            </Flex>
            <Typography.Text type="secondary" role="status">
              {!tree.all.available
                ? 'Нет доступных файлов для скачивания'
                : !count
                  ? 'Выберите файлы для скачивания'
                  : busy
                    ? 'Готовим скачивание…'
                    : 'Структура папок сохранится'}
            </Typography.Text>
          </>
        )}
      </Flex>
    </Modal>
  );
}
