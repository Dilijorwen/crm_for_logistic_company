/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { observer } from '@formily/react';
import { Alert, Button, Form, Modal, Spin, Typography, message } from 'antd';
import React, { useEffect, useState } from 'react';
import { supportsFormFolderUploads } from '../../../../contracts/processDocuments';
import { getDocumentErrorText, type ProcessDocumentDto } from '../../../entities/process-document';
import {
  draftFileRow,
  draftFolderContents,
  type FormDocumentSource,
  type ShipmentDocumentDraftBinding,
} from '../model/formDocumentDraft';
import { useFormDocumentDraft } from '../model/useFormDocumentDraft';
import { DocumentsList, EmptyFormDocumentList, FormDocumentListContext } from './DocumentsList';
import { DocumentBrowser, DocumentUploadButton, openDocumentFolderDialog } from './DocumentBrowser';
import { fileEditActions } from './documentEntryActions';

export type { DocumentFormBinding, ShipmentDocumentDraftBinding } from '../model/formDocumentDraft';

function FormFolderUploadComponent({ children, ...source }: FormDocumentSource & { children?: React.ReactNode }) {
  const { resource: collection, shipmentDraft } = source;
  const [folder, setFolder] = useState<string | null>(null);
  const [modal, modalHolder] = Modal.useModal();
  useEffect(() => setFolder(null), [collection, shipmentDraft]);
  const {
    batches,
    removals,
    stageRemoval,
    cancelRemovals,
    busy,
    error,
    revision,
    accessKey,
    currentAccess,
    canStage,
    isCreatingDocuments,
    stage,
    clearDraft,
    editFile,
  } = useFormDocumentDraft(source, folder);

  async function editDraftFile(file: ProcessDocumentDto, title: string | null) {
    try {
      await editFile(file.id, title);
    } catch (reason) {
      message.error(
        getDocumentErrorText(reason, title === null ? 'Не удалось удалить файл.' : 'Не удалось сохранить имя.'),
      );
      throw reason;
    }
  }

  const draftActions = busy
    ? {}
    : fileEditActions(modal, {
        rename: editDraftFile,
        remove: (file) => editDraftFile(file, null),
        deleteMessage: 'Файл будет удалён из черновика и не попадёт в хранилище.',
      });

  const canShowUpload = canStage && (!shipmentDraft || folder !== null);
  const clearDraftButton = (batches.length > 0 || removals.length > 0) && (
    <>
      {removals.length > 0 && (
        <Button disabled={busy} onClick={cancelRemovals}>
          Отменить удаление
        </Button>
      )}
      {batches.length > 0 && (
        <Button disabled={busy} onClick={clearDraft}>
          Очистить черновик
        </Button>
      )}
    </>
  );
  const draftError = error && <Alert type="error" showIcon message={error} />;

  if (accessKey) {
    if (!currentAccess) return <Spin aria-label="Проверка прав на документы" />;
    if (currentAccess.error || !currentAccess.permissions?.canRead) {
      return (
        <>
          {currentAccess.error && <Alert type="error" showIcon message={currentAccess.error} />}
          {clearDraftButton && draftError}
          {clearDraftButton}
        </>
      );
    }
  }

  if (isCreatingDocuments) {
    const { files, folders, breadcrumbs } = draftFolderContents(batches, folder, Boolean(shipmentDraft));
    const createFolder = (target = folder) =>
      openDocumentFolderDialog(modal, (name) =>
        stage(async () => ({ files: [], emptyFolders: [name] }), undefined, target),
      );
    return (
      <DocumentBrowser
        variant="section"
        back={folder ? () => setFolder(breadcrumbs.at(-2)?.id ?? null) : undefined}
        title={shipmentDraft ? 'Документы ДТ' : 'Документы ТС'}
      >
        {modalHolder}
        {draftError}
        {!canStage && <Alert type="info" showIcon message="У вас нет права загружать документы в разделе ВЭД." />}
        {(canShowUpload || clearDraftButton) && (
          <div className="process-documents-toolbar">
            {canShowUpload && (
              <DocumentUploadButton
                key={folder}
                busy={busy}
                destination={breadcrumbs.at(-1)?.title}
                upload={stage}
                createFolder={() => createFolder()}
              />
            )}
            {clearDraftButton}
          </div>
        )}
        {folder && (
          <div className="process-documents-breadcrumbs">
            <Button type="link" className="process-documents-crumb" onClick={() => setFolder(null)}>
              К списку файлов
            </Button>
            {breadcrumbs.map(({ id, title }) => (
              <React.Fragment key={id}>
                <span>/</span>
                {id === folder ? (
                  <Typography.Text strong>{title}</Typography.Text>
                ) : (
                  <Button type="link" className="process-documents-crumb" onClick={() => setFolder(id)}>
                    {title}
                  </Button>
                )}
              </React.Fragment>
            ))}
          </div>
        )}
        <DocumentsList
          files={files}
          {...draftActions}
          folderNavigation={{
            folders,
            folderId: folder,
            breadcrumbs,
            setFolderId: (id) => setFolder(id === null ? null : String(id)),
          }}
          allowDropAtCurrentFolder={canShowUpload}
          uploadTo={
            canStage && !busy
              ? (destination) => {
                  const path = destination ? String(destination.id) : folder;
                  return { upload: (select) => stage(select, undefined, path), createFolder: () => createFolder(path) };
                }
              : undefined
          }
        />
      </DocumentBrowser>
    );
  }

  const controls: NonNullable<React.ContextType<typeof FormDocumentListContext>>['controls'] = ({
    folderId: destinationId,
    folderTitle,
    canUpload,
  }) => (
    <>
      {modalHolder}
      {draftError}
      {canShowUpload ? (
        <div className="process-documents-toolbar">
          <DocumentUploadButton
            key={destinationId}
            busy={busy}
            disabled={!canUpload}
            destination={folderTitle}
            upload={(selection) => stage(selection, destinationId)}
          />
          {clearDraftButton}
        </div>
      ) : canStage ? null : (collection === 'shipments' || collection === 'transport_runs') &&
        currentAccess?.permissions?.canRead ? (
        <>
          <Alert type="info" showIcon message="У вас нет права загружать документы в разделе ВЭД." />
          {clearDraftButton}
        </>
      ) : (
        <Alert type="info" showIcon message="Добавьте блок загрузки рядом со штатной формой записи." />
      )}
    </>
  );
  return (
    <FormDocumentListContext.Provider
      value={{
        controls,
        removals,
        stageRemoval: source.findForm && !busy ? stageRemoval : undefined,
        files: batches.flatMap(({ files }) => files.map((file) => draftFileRow(file))),
        emptyFolders: batches.flatMap(({ emptyFolders }) => emptyFolders ?? []),
        ...draftActions,
        uploadTo:
          canStage && !busy
            ? (folderId) => ({
                upload: (selection) => stage(selection, folderId),
                createFolder: supportsFormFolderUploads(collection)
                  ? () =>
                      openDocumentFolderDialog(modal, (name) =>
                        stage(async () => ({ files: [], emptyFolders: [name] }), folderId),
                      )
                  : undefined,
              })
            : undefined,
      }}
    >
      <React.Fragment key={revision}>{children ?? <EmptyFormDocumentList />}</React.Fragment>
    </FormDocumentListContext.Provider>
  );
}

export const FormFolderUpload = observer(FormFolderUploadComponent);

export function WorkspaceShipmentDraftUpload({ binding }: { binding: ShipmentDocumentDraftBinding }) {
  const company: unknown = Form.useWatch(
    (values) => binding.companyPath().reduce((current, key) => current?.[key], values),
    { form: binding.form, preserve: true },
  );
  return <FormFolderUpload resource="shipments" shipmentDraft={binding} draftCompany={company} />;
}
