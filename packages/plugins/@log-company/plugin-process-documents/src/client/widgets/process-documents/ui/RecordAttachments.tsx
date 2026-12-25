/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { useAPIClient } from '@nocobase/client';
import { Alert, Button, Modal, Select, Space, Spin, message } from 'antd';
import { useDocumentSharing } from './useDocumentSharing';
import React, { useEffect, useMemo, useState } from 'react';
import {
  RecordAttachmentsApi,
  getDocumentErrorText,
  isDocumentAccessDenied,
  recordAttachmentTarget,
} from '../../../entities/process-document';
import type { RecordAttachment, RecordAttachmentField } from '../../../entities/process-document';
import { openDocumentTab, DocumentPreviewDialog, downloadWithFeedback } from './DocumentPreviewDialog';
import { useDocumentArchive } from './DocumentArchiveDialog';
import { DocumentsList, FormDocumentListContext } from './DocumentsList';
import { DocumentBrowser } from './DocumentBrowser';
import { recordAttachmentsChangedEvent } from '../model/formDocumentDraft';

export { permitAttachmentsChangedEvent } from '../model/formDocumentDraft';

interface RecordAttachmentsProps {
  recordId: string | number;
  collection: string;
  dataSourceKey: string;
  fields: RecordAttachmentField[];
  extraFolders?: Array<{ id: string; title: string; open(): void }>;
  readOnly?: boolean;
  canUpdateField?: (collection: string, field: string, dataSourceKey: string) => Promise<boolean>;
}

export function RecordAttachments({ fields, ...record }: RecordAttachmentsProps) {
  const [selected, setSelected] = useState<string>();
  const field =
    fields.find(({ name }) => name === selected) ??
    fields.find(({ name }) => name === 'documents') ??
    (fields.length === 1 ? fields[0] : undefined);
  if (!fields.length) {
    return <Alert type="info" showIcon message="В этой коллекции нет поля типа «Вложение»." />;
  }
  return (
    <Space direction="vertical" style={{ width: '100%' }}>
      {fields.length > 1 && (
        <Select
          aria-label="Поле вложений"
          placeholder="Выберите поле вложений"
          value={field?.name}
          options={fields.map(({ name, title }) => ({ value: name, label: title }))}
          onChange={setSelected}
        />
      )}
      {field && <AttachmentFieldDocuments key={field.name} {...record} field={field} />}
    </Space>
  );
}

function AttachmentFieldDocuments({
  recordId,
  collection,
  dataSourceKey,
  field,
  extraFolders,
  canUpdateField,
  readOnly = false,
}: Omit<RecordAttachmentsProps, 'fields'> & { field: RecordAttachmentField }) {
  const client = useAPIClient();
  const archive = useDocumentArchive();
  const { name, multiple } = field;
  const api = useMemo(
    () => new RecordAttachmentsApi(client, collection, recordId, name, multiple, dataSourceKey),
    [client, collection, recordId, name, multiple, dataSourceKey],
  );
  const [result, setResult] = useState<{
    files: RecordAttachment[];
    canDelete?: boolean;
    canUpload?: boolean;
    hidden?: boolean;
  }>();
  const [error, setError] = useState<string>();
  const draft = React.useContext(FormDocumentListContext);
  const [revision, setRevision] = useState(0);
  const [preview, setPreview] = useState<RecordAttachment>();
  const [deleting, setDeleting] = useState<RecordAttachment>();
  const changeEvent =
    dataSourceKey === 'main' && (collection === 'permit_documents' || collection === 'contracts')
      ? recordAttachmentsChangedEvent(collection, recordId)
      : undefined;

  useEffect(() => {
    const eventBus = client.app?.eventBus;
    if (!changeEvent || !eventBus) return;
    const refresh = () => {
      setPreview(undefined);
      setDeleting(undefined);
      setRevision((value) => value + 1);
    };
    eventBus.addEventListener(changeEvent, refresh);
    return () => eventBus.removeEventListener(changeEvent, refresh);
  }, [client, changeEvent]);

  useEffect(() => {
    let active = true;
    setError(undefined);
    setResult(undefined);
    async function load() {
      try {
        const files = await api.load({ includeAuthor: dataSourceKey === 'main' });
        const fieldAccess =
          !files.hidden &&
          !readOnly &&
          !field.readOnly &&
          Boolean(await canUpdateField?.(collection, name, dataSourceKey));
        if (active)
          setResult({
            ...files,
            canUpload: files.canUpdate && fieldAccess,
            canDelete: (files.canDelete ?? files.canUpdate) && fieldAccess,
          });
      } catch (error) {
        if (!active) return;
        if (isDocumentAccessDenied(error)) setResult({ files: [], hidden: true });
        else setError(getDocumentErrorText(error, 'Не удалось загрузить список документов.'));
      }
    }
    load();
    return () => {
      active = false;
    };
  }, [api, canUpdateField, collection, dataSourceKey, field.readOnly, name, readOnly, revision]);

  function deleteFile() {
    if (!deleting || !result?.canDelete || !draft?.stageRemoval) return;
    try {
      draft.stageRemoval(
        collection,
        recordId,
        name,
        deleting.id,
        undefined,
        attachmentFolderKeys(deleting.folders ?? []),
      );
      setDeleting(undefined);
    } catch (error) {
      message.error(getDocumentErrorText(error, 'Не удалось добавить удаление в черновик.'));
    }
  }

  const target = React.useCallback(
    (file: RecordAttachment) =>
      recordAttachmentTarget(
        client,
        file,
        { collection, recordId },
        { reader: api, native: dataSourceKey === 'main' && name === 'documents' },
      ),
    [client, collection, recordId, name, dataSourceKey, api],
  );
  const sharing = useDocumentSharing(target);
  const previewTarget = useMemo(() => preview && target(preview), [preview, target]);

  function downloadFile(file: RecordAttachment) {
    return downloadWithFeedback(target(file));
  }

  if (error)
    return (
      <Alert
        type="error"
        showIcon
        message={error}
        action={<Button onClick={() => setRevision((value) => value + 1)}>Повторить</Button>}
      />
    );
  if (!result) return <Spin aria-label="Загрузка документов" />;
  if (result.hidden) return null;

  const visible = result;
  function renderFolder(directory: string[]): React.ReactNode {
    const folderId = directory.join('/') || null;
    const sizes = new Map<string, number>();
    const files = visible.files.filter((file) => {
      const path = file.folders ?? [];
      if (!directory.every((part, index) => part === path[index])) return false;
      if (path.length === directory.length) return true;
      const title = path[directory.length];
      sizes.set(title, (sizes.get(title) ?? 0) + (file.file_size ?? 0));
      return false;
    });
    const folders = [...sizes]
      .sort(([left], [right]) => left.localeCompare(right, 'ru'))
      .map(([title, file_size]) => ({
        id: [...directory, title].join('/'),
        title,
        file_size,
      }));
    const context = draft?.atFolder?.(folderId, attachmentFolderKeys(directory), directory, folders) ?? draft;
    return (
      <FormDocumentListContext.Provider value={context && { ...context, removalField: name }}>
        <DocumentsList<RecordAttachment>
          files={files}
          allowDraftDrop={visible.canUpload}
          draftFolderId={folderId}
          extraFolders={!folderId ? extraFolders : undefined}
          folderNavigation={{
            folderId,
            folders,
            breadcrumbs: directory.map((title, index) => ({ id: directory.slice(0, index + 1).join('/'), title })),
            renderChildren: ({ title }) => renderFolder([...directory, title]),
            downloadFolder: ({ title }) =>
              archive.open(['permit:' + recordId, ...[...directory, title].map((part) => 'name:' + part)]),
          }}
          shareFile={sharing.action}
          previewFile={(file) => {
            if (!openDocumentTab(target(file))) setPreview(file);
          }}
          emptyDescription="Документов пока нет"
          downloadFile={downloadFile}
          deleteFile={visible.canDelete && draft?.stageRemoval ? setDeleting : undefined}
        />
      </FormDocumentListContext.Provider>
    );
  }
  return (
    <DocumentBrowser title="Документы">
      {sharing.dialog}
      {archive.dialog}
      {renderFolder([])}
      {deleting && (
        <Modal
          open
          title={`Удалить файл «${deleting.title}»?`}
          okText="Удалить"
          okButtonProps={{ danger: true, disabled: !draft?.stageRemoval }}
          cancelText="Отмена"
          onCancel={() => setDeleting(undefined)}
          onOk={deleteFile}
        >
          Файл будет удалён только после сохранения карточки. Если отменить изменения, файл останется.
        </Modal>
      )}
      {previewTarget && <DocumentPreviewDialog file={previewTarget} onClose={() => setPreview(undefined)} />}
    </DocumentBrowser>
  );
}

function attachmentFolderKeys(path: string[]) {
  return path.map((_, index) => 'folder:' + path.slice(0, index + 1).join('/'));
}
