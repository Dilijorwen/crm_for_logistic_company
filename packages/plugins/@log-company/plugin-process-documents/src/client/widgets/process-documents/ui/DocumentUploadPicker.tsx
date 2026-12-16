/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { FileOutlined, FolderOutlined, UploadOutlined } from '@ant-design/icons';
import { Alert, Button, Flex, Modal, Spin, Tree, Typography, message } from 'antd';
import React, { forwardRef, useImperativeHandle, useRef, useState } from 'react';
import { getDocumentErrorText } from '../../../entities/process-document';
import { readDroppedDocuments } from '../model/droppedDocuments';
import { formatSize, previewUpload, type DocumentUploadTarget, type UploadSelection } from '../model/uploadSelection';

export interface UploadPicker {
  choose(target: DocumentUploadTarget, kind: 'files' | 'folder'): void;
  drop(target: DocumentUploadTarget, transfer: DataTransfer): Promise<void>;
}

interface Review {
  target: DocumentUploadTarget;
  selection: UploadSelection;
  preview: ReturnType<typeof previewUpload>;
  conflict: boolean;
}

function quantity(count: number) {
  const last = count % 10;
  if (count % 100 < 11 || count % 100 > 14) {
    if (last === 1) return `${count} файл`;
    if (last >= 2 && last <= 4) return `${count} файла`;
  }
  return `${count} файлов`;
}

export const DocumentUploadPicker = forwardRef<UploadPicker>(function DocumentUploadPicker(_, ref) {
  const fileInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const selected = useRef<DocumentUploadTarget>();
  const pending = useRef(false);
  const [reading, setReading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [review, setReview] = useState<Review>();

  async function prepare(target: DocumentUploadTarget, read: () => Promise<UploadSelection>) {
    if (pending.current) return;
    if (!target.existingFolders) {
      await target.upload(read);
      return;
    }
    pending.current = true;
    setReading(true);
    try {
      const selection = await read();
      if (!selection.emptyFolders.length && !selection.files.some(({ name }) => name.includes('/'))) {
        setReading(false);
        await target.upload(async () => selection);
        return;
      }
      const preview = previewUpload(selection);
      const normalize = (name: string) => name.trim().toLowerCase();
      const names = new Set((await target.existingFolders()).map(normalize));
      const conflict = preview.roots.some(({ title, children }) => children && names.has(normalize(title)));
      setReview({ target, selection, preview, conflict });
    } catch (reason) {
      message.error(getDocumentErrorText(reason, 'Не удалось прочитать папку.'));
    } finally {
      pending.current = false;
      setReading(false);
    }
  }

  function choose(target: DocumentUploadTarget, kind: 'files' | 'folder') {
    if (pending.current) return;
    selected.current = target;
    (kind === 'files' ? fileInput : folderInput).current?.click();
  }
  useImperativeHandle(ref, () => ({
    choose,
    drop: (target, transfer) => prepare(target, () => readDroppedDocuments(transfer)),
  }));

  function picked(event: React.ChangeEvent<HTMLInputElement>) {
    const target = selected.current;
    selected.current = undefined;
    const files = Array.from(event.currentTarget.files ?? [], (file) => ({
      file,
      name: file.webkitRelativePath || file.name,
    }));
    event.currentTarget.value = '';
    if (
      event.currentTarget === folderInput.current &&
      (!files.length || files.some(({ file }) => !file.webkitRelativePath))
    ) {
      message.warning('Браузер не передал структуру папки. Перетащите папку в список документов.');
      return;
    }
    if (target && files.length) return prepare(target, async () => ({ files, emptyFolders: [] }));
  }

  async function submit() {
    if (pending.current || !review || review.conflict) return;
    pending.current = true;
    setSaving(true);
    try {
      if ((await review.target.upload(async () => review.selection)) !== false) setReview(undefined);
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }

  return (
    <>
      <input type="file" ref={fileInput} hidden multiple onChange={picked} />
      <input type="file" ref={folderInput} {...{ webkitdirectory: '' }} hidden multiple onChange={picked} />
      {reading && !review && <Spin fullscreen delay={200} tip="Читаем папку…" />}
      {review && (
        <Modal
          open
          title="Загрузка папки"
          width={600}
          closable={!saving && !reading}
          maskClosable={false}
          keyboard={!saving && !reading}
          onCancel={() => setReview(undefined)}
          footer={
            <Flex align="center" gap="small" wrap="wrap">
              <Typography.Text type="secondary" role="status" style={{ marginRight: 'auto' }}>
                {quantity(review.selection.files.length)} · {formatSize(review.preview.size)}
              </Typography.Text>
              <Button disabled={saving || reading} onClick={() => setReview(undefined)}>
                Отмена
              </Button>
              <Button
                type="primary"
                icon={<UploadOutlined aria-hidden="true" />}
                disabled={review.conflict || reading}
                loading={saving}
                onClick={submit}
              >
                Загрузить папку
              </Button>
            </Flex>
          }
        >
          <Flex vertical gap="small">
            <Typography.Text style={{ overflowWrap: 'anywhere' }}>
              <Typography.Text type="secondary" style={{ marginRight: 8 }}>
                Куда
              </Typography.Text>
              {review.target.destination}
            </Typography.Text>
            <Flex justify="space-between" align="center" wrap="wrap">
              <Typography.Text strong>Содержимое папки</Typography.Text>
              <Button type="link" loading={reading} disabled={saving} onClick={() => choose(review.target, 'folder')}>
                Выбрать другую папку
              </Button>
            </Flex>
            <Tree
              aria-label="Содержимое папки"
              key={JSON.stringify(review.preview.roots.map(({ key }) => key))}
              treeData={review.preview.roots}
              defaultExpandAll
              selectable={false}
              blockNode
              height={300}
              titleRender={(node) => (
                <Flex gap="small" align="center">
                  {node.children ? <FolderOutlined aria-hidden="true" /> : <FileOutlined aria-hidden="true" />}
                  <Typography.Text strong={!!node.children} ellipsis={{ tooltip: node.title }}>
                    {node.title}
                  </Typography.Text>
                  {node.size !== undefined && (
                    <Typography.Text type="secondary" style={{ marginLeft: 'auto', whiteSpace: 'nowrap' }}>
                      {formatSize(node.size)}
                    </Typography.Text>
                  )}
                </Flex>
              )}
            />
            {review.conflict ? (
              <Alert type="error" showIcon message="Такая папка уже есть. Выберите другую папку или место загрузки." />
            ) : (
              <Typography.Text type="secondary">Все вложенные папки и файлы сохранят свою структуру.</Typography.Text>
            )}
          </Flex>
        </Modal>
      )}
    </>
  );
});
