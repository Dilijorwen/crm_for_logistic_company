/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { observer } from '@formily/react';
import { Alert, Button, Form, Modal, Spin, message } from 'antd';
import React from 'react';
import { supportsFormFolderTarget, supportsFormFolderUploads } from '../../../../contracts/processDocuments';
import { getDocumentErrorText, type ProcessDocumentDto } from '../../../entities/process-document';
import { draftSummary, type FormDocumentSource, type ShipmentDocumentDraftBinding } from '../model/formDocumentDraft';
import { useFormDocumentDraft } from '../model/useFormDocumentDraft';
import {
  DocumentsList,
  EmptyFormDocumentList,
  FormDocumentListContext,
  type FormDocumentListValue,
} from './DocumentsList';
import { formDraftTree } from './formDraftTree';
import { DocumentBrowser, DocumentUploadButton, openDocumentFolderDialog } from './DocumentBrowser';
import { fileEditActions } from './documentEntryActions';

export type { DocumentFormBinding, ShipmentDocumentDraftBinding } from '../model/formDocumentDraft';

function FormFolderUploadComponent({ children, ...source }: FormDocumentSource & { children?: React.ReactNode }) {
  const { resource: collection, shipmentDraft } = source;
  const [modal, modalHolder] = Modal.useModal();
  const {
    batches,
    removals,
    pendingRemovals,
    undoRemoval,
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
  } = useFormDocumentDraft(source);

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

  const canShowUpload = canStage && !shipmentDraft;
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

  const supportsFolders = supportsFormFolderUploads(collection);
  const summary = draftSummary(batches, pendingRemovals);
  const controls: FormDocumentListValue['controls'] = ({ canUpload }) => (
    <>
      {modalHolder}
      {draftError}
      {!canStage && (
        <Alert
          type="info"
          showIcon
          message={
            supportsFolders && currentAccess?.permissions?.canRead
              ? 'У вас нет права загружать документы в разделе ВЭД.'
              : 'Добавьте блок загрузки рядом со штатной формой записи.'
          }
        />
      )}
      {(canShowUpload || clearDraftButton) && (
        <div className="process-documents-toolbar">
          {canShowUpload && (
            <DocumentUploadButton
              busy={busy}
              disabled={!canUpload}
              upload={stage}
              createFolder={supportsFolders && canUpload ? () => createFolder(undefined, null, []) : undefined}
            />
          )}
          {clearDraftButton}
        </div>
      )}
    </>
  );

  function createFolder(folderId: Parameters<typeof stage>[1], path: string | null, ancestors: string[]) {
    openDocumentFolderDialog(modal, (name) =>
      stage(async () => ({ files: [], emptyFolders: [name] }), folderId, path, ancestors),
    );
  }

  const context = formDraftTree(
    {
      controls,
      footer: summary && (
        <div role="status" className="process-documents-form-hint">
          При сохранении {summary}
        </div>
      ),
      removals,
      stageRemoval: source.findForm && !busy ? stageRemoval : undefined,
      undoRemoval,
      ...draftActions,
    },
    {
      batches,
      pendingRemovals,
      shipmentDraft: Boolean(shipmentDraft),
      supportsFolders: supportsFormFolderTarget(collection),
      stage: canStage && !busy ? stage : undefined,
      createFolder: supportsFolders ? createFolder : undefined,
    },
  );

  return (
    <FormDocumentListContext.Provider value={context}>
      {isCreatingDocuments ? (
        <DocumentBrowser variant="section" title={shipmentDraft ? 'Документы ДТ' : 'Документы ТС'}>
          <DocumentsList files={[]} allowDropAtCurrentFolder={canShowUpload} />
        </DocumentBrowser>
      ) : (
        <React.Fragment key={revision}>{children ?? <EmptyFormDocumentList />}</React.Fragment>
      )}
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
