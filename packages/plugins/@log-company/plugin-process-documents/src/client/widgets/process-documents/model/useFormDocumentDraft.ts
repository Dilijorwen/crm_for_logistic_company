/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { useAPIClient } from '@nocobase/client';
import type { SingleRecordResource } from '@nocobase/flow-engine';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FORM_DOCUMENT_DRAFT_HEADER,
  FORM_DOCUMENT_REMOVALS_HEADER,
  documentRecordId,
  FORM_DOCUMENT_DRAFT_PENDING,
  isDocumentFormResource,
  supportsFormFolderUploads,
  type DocumentIdentifier,
} from '../../../../contracts/processDocuments';
import {
  FormDocumentDraftsApi,
  getDocumentErrorText,
  type FormDocumentBatch,
} from '../../../entities/process-document';
import {
  draftLocation,
  formRemovalHeader,
  formRecordId,
  prepareFormRemoval,
  targetsRemovedFolder,
  catalogAttachmentsChanged,
  recordAttachmentsChangedEvent,
  type DocumentFormBinding,
  type FormDocumentRemoval,
  type FormDocumentSource,
  type StagedDocumentBatch,
} from './formDocumentDraft';
import type { UploadSelection } from './uploadSelection';
import { useDocumentAccess } from './useDocumentAccess';

const attached = new WeakSet<SingleRecordResource>();

function reportCleanupError() {
  console.warn('[process-documents] Временные файлы будут удалены автоочисткой.');
}

function tokens(batches: FormDocumentBatch[]) {
  return batches.map(({ token }) => token);
}

function useDraftAccess(source: FormDocumentSource, api: FormDocumentDraftsApi) {
  const { resource, findForm, shipmentDraft } = source;
  const { recordId, companyId, isCreatingDocuments } = draftLocation(source);
  const accessKey = recordId !== undefined ? JSON.stringify([resource, recordId, companyId]) : undefined;
  const loadAccess = useCallback(() => {
    if (recordId !== undefined && (resource === 'shipments' || resource === 'transport_runs')) {
      return api.folderPermissions(resource, recordId, companyId);
    }
  }, [recordId, api, resource, companyId]);
  const currentAccess = useDocumentAccess(accessKey, loadAccess);
  const canStage =
    Boolean(findForm || shipmentDraft) &&
    (!supportsFormFolderUploads(resource) || currentAccess?.permissions?.canWrite === true);
  return { accessKey, currentAccess, canStage, companyId, isCreatingDocuments };
}

function clearRemovals(session: DraftSession) {
  session.binding?.resource.removeRequestHeader(FORM_DOCUMENT_REMOVALS_HEADER);
  session.removals = [];
}

interface DraftSession {
  removals: FormDocumentRemoval[];
  batches: StagedDocumentBatch[];
  binding?: DocumentFormBinding;
  unbind?: () => void;
  mounted: boolean;
  busy: boolean;
  generation: number;
}

function updateHeader(session: DraftSession, pending = false) {
  const resource = session.binding?.resource;
  if (!resource) return;
  const values = pending ? FORM_DOCUMENT_DRAFT_PENDING : tokens(session.batches).join(',');
  if (values) resource.addRequestHeader(FORM_DOCUMENT_DRAFT_HEADER, values);
  else resource.removeRequestHeader(FORM_DOCUMENT_DRAFT_HEADER);
}

export function useFormDocumentDraft(source: FormDocumentSource) {
  const { resource: collection, findForm, shipmentDraft } = source;
  const client = useAPIClient();
  const api = useMemo(() => new FormDocumentDraftsApi(client), [client]);
  const access = useDraftAccess(source, api);
  const [pendingRemovals, setRemovals] = useState<FormDocumentRemoval[]>([]);
  const removals = pendingRemovals.map(({ key }) => key);
  const [batches, setBatches] = useState<StagedDocumentBatch[]>([]);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const session = useRef<DraftSession>({ removals: [], batches: [], mounted: false, busy: false, generation: 0 });

  useEffect(() => {
    const current = session.current;
    current.mounted = true;
    current.busy = false;
    setBatches(current.batches);
    setRemovals(current.removals);
    setBusy(false);
    setError(undefined);
    return () => {
      current.mounted = false;
      current.generation += 1;
      clearRemovals(current);
      current.unbind?.();
      shipmentDraft?.setTokens([]);
      api.discard(tokens(current.batches)).catch(reportCleanupError);
      current.batches = [];
    };
  }, [api, collection, shipmentDraft]);

  function bind(form: DocumentFormBinding, recordId: string | undefined) {
    const current = session.current;
    if (current.binding?.resource === form.resource) return;
    if (current.binding || attached.has(form.resource)) {
      throw new Error('Для сохранения файлов используйте один блок загрузки на форму.');
    }
    const finish = (saved: boolean) => {
      const previous = tokens(current.batches);
      const changed = previous.length > 0 || current.removals.length > 0;
      clearRemovals(current);
      setRemovals(current.removals);
      current.generation += 1;
      current.busy = false;
      current.batches = [];
      updateHeader(current);
      setBatches(current.batches);
      setBusy(false);
      setError(undefined);
      if (!saved) {
        api.discard(previous).catch(reportCleanupError);
        return;
      }
      setRevision((value) => value + 1);
      // The details popup stays mounted in a separate FlowEngine while its editor is open.
      const bus = client.app?.eventBus;
      if (changed && bus) {
        if (recordId) bus.dispatchEvent(new Event(recordAttachmentsChangedEvent(collection, recordId)));
        bus.dispatchEvent(
          new CustomEvent(catalogAttachmentsChanged, { detail: { resource: collection, id: recordId } }),
        );
      }
    };
    const reset = () => finish(false);
    const saved = () => finish(true);
    attached.add(form.resource);
    current.binding = form;
    form.resource.on('saved', saved);
    form.model.emitter.on('onFieldReset', reset);
    current.unbind = () => {
      form.resource.off('saved', saved);
      form.model.emitter.off('onFieldReset', reset);
      form.resource.removeRequestHeader(FORM_DOCUMENT_DRAFT_HEADER);
      attached.delete(form.resource);
      current.binding = undefined;
      current.unbind = undefined;
    };
  }

  async function updateDraft(
    change: (previous: StagedDocumentBatch[], active: () => boolean) => Promise<StagedDocumentBatch[]>,
  ) {
    const current = session.current;
    if (!current.mounted) return;
    if (current.busy) throw new Error('Временные файлы уже изменяются.');
    const generation = current.generation;
    const active = () => current.mounted && current.generation === generation;
    const previous = current.batches;
    current.busy = true;
    setBusy(true);
    try {
      updateHeader(current, true);
      shipmentDraft?.setTokens([FORM_DOCUMENT_DRAFT_PENDING]);
      const next = await change(previous, active);
      if (!active()) {
        // Reset or replacement already released the old tokens. Discard only the late upload.
        const existing = new Set(tokens(previous));
        await api.discard(tokens(next).filter((token) => !existing.has(token))).catch(reportCleanupError);
        return;
      }
      current.batches = next;
      setBatches(next);
      setError(undefined);
    } catch (reason) {
      if (active()) throw reason;
    } finally {
      if (active()) {
        current.busy = false;
        updateHeader(current);
        shipmentDraft?.setTokens(tokens(current.batches));
        setBusy(false);
      }
    }
  }

  async function stage(
    select: () => Promise<UploadSelection>,
    folderId?: DocumentIdentifier | null,
    targetPath: string | null = null,
    ancestors: string[] = [],
  ) {
    if (session.current.busy || !session.current.mounted || !access.canStage || (shipmentDraft && targetPath === null))
      return;
    setError(undefined);
    try {
      const form = findForm?.();
      if (!shipmentDraft && !form)
        throw new Error('Блок загрузки должен находиться рядом с одной штатной формой добавления или изменения.');
      const recordId = form?.resource.isNewRecord ? undefined : formRecordId(form);
      const resource = shipmentDraft ? 'shipments' : form?.resource.getResourceName();
      if (
        !isDocumentFormResource(resource) ||
        resource !== collection ||
        (form && !form.resource.isNewRecord && !recordId)
      )
        throw new Error('Не удалось определить сохраняемую запись.');
      if (form) bind(form, recordId);
      await updateDraft(async (previous, active) => {
        const { files, emptyFolders } = await select();
        if (!active()) return previous;
        const prefix = targetPath ? `${targetPath}/` : '';
        const folders = supportsFormFolderUploads(resource) ? emptyFolders?.map((name) => prefix + name) : undefined;
        if (!files.length && !folders?.length) throw new Error('В выбранной папке нет файлов.');
        const uploads = prefix ? files.map((item) => ({ ...item, name: prefix + item.name })) : files;
        const target = { folderId, ancestors, files: uploads, emptyFolders: folders };
        if (session.current.removals.some((removal) => targetsRemovedFolder(removal, target)))
          throw new Error('Сначала отмените удаление папки, в которую добавляете файлы.');
        const batch = await api.stage(
          { resource, recordId: recordId ?? null },
          uploads,
          folderId,
          folders,
          access.companyId,
        );
        return [...previous, { ...batch, folderId, ancestors }];
      });
    } catch (reason) {
      setError(getDocumentErrorText(reason, 'Не удалось добавить файлы.'));
    }
  }

  function stageRemoval(
    resource: string,
    recordId: DocumentIdentifier,
    field: string,
    fileId: DocumentIdentifier,
    deletionVersion?: string,
    ancestors: string[] = [],
    folderPath?: string[],
  ) {
    const current = session.current;
    const form = findForm?.();
    const id = documentRecordId(recordId);
    const attachmentId = documentRecordId(fileId);
    if (
      !current.mounted ||
      current.busy ||
      !form ||
      form.resource.isNewRecord ||
      !id ||
      !attachmentId ||
      (collection !== 'contracts' && collection !== 'permit_documents' && field !== 'file' && field !== 'folder') ||
      resource !== collection ||
      form.resource.getResourceName() !== resource ||
      formRecordId(form) !== id ||
      !/^[a-zA-Z_][a-zA-Z0-9_]{0,127}$/.test(field)
    ) {
      throw new Error('Для удаления откройте форму редактирования этой записи.');
    }
    const removal = {
      key: field + ':' + attachmentId,
      deletionVersion,
      ancestors,
      folderPath,
    };
    if (current.batches.some((batch) => targetsRemovedFolder(removal, batch)))
      throw new Error('Перед удалением папки сохраните форму или уберите черновики из этой папки.');
    const next = prepareFormRemoval(collection, id, current.removals, removal);
    bind(form, id);
    form.resource.addRequestHeader(FORM_DOCUMENT_REMOVALS_HEADER, next.header);
    current.removals = next.removals;
    setRemovals(next.removals);
  }

  function undoRemoval(key: string) {
    const current = session.current;
    const id = formRecordId(current.binding);
    if (!current.mounted || !current.binding || !id) return;
    const rest = current.removals.filter((entry) => entry.key !== key);
    if (rest.length === current.removals.length) return;
    if (rest.length) {
      current.binding.resource.addRequestHeader(FORM_DOCUMENT_REMOVALS_HEADER, formRemovalHeader(collection, id, rest));
      current.removals = rest;
    } else {
      clearRemovals(current);
    }
    setRemovals(current.removals);
  }

  function cancelRemovals() {
    if (!session.current.removals.length) return;
    clearRemovals(session.current);
    setRemovals(session.current.removals);
    setRevision((value) => value + 1);
  }

  async function clearDraft() {
    try {
      await updateDraft(async (previous, active) => {
        await api.discard(tokens(previous));
        if (active()) cancelRemovals();
        return [];
      });
    } catch (reason) {
      setError(getDocumentErrorText(reason, 'Не удалось удалить временные файлы.'));
    }
  }

  function editFile(fileId: DocumentIdentifier, title: string | null) {
    return updateDraft(async (previous) => {
      const batch = previous.find(({ files }) => files.some(({ id }) => id === fileId));
      if (!batch) return previous;
      const next = await api.editFile(batch.token, String(fileId), title);
      return previous.flatMap((item) =>
        item === batch ? (next ? [{ ...next, folderId: item.folderId, ancestors: item.ancestors }] : []) : [item],
      );
    });
  }

  return {
    ...access,
    batches,
    removals,
    pendingRemovals,
    undoRemoval,
    stageRemoval,
    cancelRemovals,
    busy,
    error,
    revision,
    stage,
    clearDraft,
    editFile,
  };
}
