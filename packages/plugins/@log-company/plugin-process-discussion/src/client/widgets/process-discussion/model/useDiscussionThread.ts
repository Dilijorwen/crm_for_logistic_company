/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { isEmptyResourceKey } from '@log-company/plugin-process-governance/client';
import { useAPIClient } from '@nocobase/client';
import { message } from 'antd';
import type { MessageDraft } from '@log-company/plugin-communication-ui/client';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  createDiscussionComment,
  WorkspaceDiscussionApi,
  type WorkspaceDiscussionMessage as DiscussionMessage,
} from '../../../entities/discussion';
import { getErrorText, useDiscussionMessages } from './useDiscussionMessages';
import {
  asRecord,
  PROCESS_DISCUSSION_ATTACHMENT_PURPOSE,
  PROCESS_DISCUSSION_ATTACHMENT_PURPOSE_FIELD,
} from '../../../../shared/processDiscussionAttachments';

import { prepareMentions, submissionDraft, type MentionDraft } from './discussionMentions';

export const ATTACHMENT_FIELD = 'attachment';
export type ProcessResourceKey = string | number;
export type AttachmentRecord = NonNullable<DiscussionMessage['attachment']>[number];

function getProcessAssociationValue(processKey: ProcessResourceKey) {
  if (typeof processKey === 'string' && processKey.includes('=')) {
    const params = new URLSearchParams(processKey);
    const values = Array.from(params.entries()).reduce<Record<string, ProcessResourceKey>>((carry, [key, value]) => {
      if (!isEmptyResourceKey(value)) {
        carry[key] = value;
      }
      return carry;
    }, {});
    if (Object.keys(values).length) {
      return values;
    }
  }
  return { id: processKey };
}

function getProcessForeignKeyValue(processKey: ProcessResourceKey, association: Record<string, ProcessResourceKey>) {
  if (!isEmptyResourceKey(association.id)) return association.id;
  const values = Object.values(association).filter((value) => !isEmptyResourceKey(value));
  return values.length === 1 ? values[0] : processKey;
}

export interface PendingAttachment {
  file: File;
  percent?: number;
  status: 'uploading' | 'done' | 'error' | 'removing';
  id?: AttachmentRecord['id'];
}

function attachmentInUse(error: unknown): boolean {
  const response = asRecord(asRecord(error).response);
  const { errors } = asRecord(response.data);
  return (
    response.status === 409 &&
    Array.isArray(errors) &&
    errors.length === 1 &&
    asRecord(errors[0]).code === 'ATTACHMENT_IN_USE'
  );
}

export function useDiscussionThread(
  processKey: ProcessResourceKey | undefined,
  workspaceEntity: 'run' | 'shipment' | undefined,
  draft: MessageDraft<PendingAttachment, MentionDraft>,
  focusId?: string,
) {
  const api = useAPIClient();
  const workspaceApi = useMemo(() => new WorkspaceDiscussionApi(api), [api]);
  const [sendError, setSendError] = useState<string>();
  const { loadLatest, removeFromList, ...feed } = useDiscussionMessages(
    workspaceApi,
    processKey,
    workspaceEntity,
    focusId,
  );
  const processKeyRef = useRef<ProcessResourceKey | undefined>(processKey);
  const { files, setFiles, text, sending } = draft;

  useEffect(() => {
    processKeyRef.current = processKey;
    return () => {
      processKeyRef.current = undefined;
    };
  }, [loadLatest, processKey]);

  async function deleteComment(comment: DiscussionMessage) {
    try {
      await workspaceApi.remove(comment);
      if (processKeyRef.current !== processKey) return;
      removeFromList(comment);
      await loadLatest('delete');
    } catch {
      message.error('Не удалось удалить комментарий. Проверьте права доступа и обновите обсуждение.');
    }
  }

  function changeFile(file: File, changes: Partial<PendingAttachment>) {
    setFiles((current) => current.map((item) => (item.file === file ? { ...item, ...changes } : item)));
  }

  async function upload(file: File) {
    const formData = new FormData();
    formData.append('file', file);
    formData.append(PROCESS_DISCUSSION_ATTACHMENT_PURPOSE_FIELD, PROCESS_DISCUSSION_ATTACHMENT_PURPOSE);
    try {
      const response = await api.request({
        url: 'attachments:create?attachmentField=shipment_comments.' + ATTACHMENT_FIELD,
        method: 'post',
        data: formData,
        onUploadProgress: ({ total, loaded }) => {
          if (total) changeFile(file, { percent: Math.round((loaded / total) * 100) });
        },
      });
      const { id } = asRecord(response?.data?.data);
      if ((typeof id !== 'string' && typeof id !== 'number') || !id) {
        throw new Error('В ответе нет идентификатора вложения.');
      }
      changeFile(file, { status: 'done', id });
    } catch {
      changeFile(file, { status: 'error' });
    }
  }

  async function selectFiles(selected: File[]) {
    setFiles((current) => [...current, ...selected.map((file): PendingAttachment => ({ file, status: 'uploading' }))]);
    await Promise.all(selected.map(upload));
  }

  async function removeFile(item: PendingAttachment) {
    if (sending || item.status === 'uploading' || item.status === 'removing') return;
    if (item.id != null) {
      changeFile(item.file, { status: 'removing' });
      try {
        await api.request({
          url: 'processDiscussionAttachments:discard',
          method: 'post',
          data: { attachmentId: item.id },
          skipNotify: true,
        });
      } catch (error) {
        if (!attachmentInUse(error)) {
          changeFile(item.file, { status: 'done' });
          message.warning(getErrorText(error, 'Не удалось удалить файл из хранилища. Повторите попытку.'));
          return;
        }
        if (processKeyRef.current === processKey) {
          setSendError(undefined);
          message.info('Файл убран из черновика. В исходной записи он сохранён.');
        }
      }
    }
    setFiles((current) => current.filter((entry) => entry.file !== item.file));
  }

  const canSubmit =
    !sending && (!!text.trim() || files.length > 0) && files.every((file) => file.status === 'done' && file.id != null);

  async function submit() {
    if (!canSubmit || isEmptyResourceKey(processKey)) return;
    setSendError(undefined);
    const normalizedText = text.trim();
    const attachmentIds = files.flatMap(({ id }) => (id == null ? [] : [id]));
    try {
      const attempt = workspaceEntity === 'run' ? submissionDraft(draft.metadata, attachmentIds) : undefined;
      await draft.send(async () => {
        if (attempt) {
          const prepared = prepareMentions(text, attempt);
          await workspaceApi.send(processKey, prepared.text, attachmentIds, {
            ...prepared.submission,
            requestId: attempt.requestId,
          });
          return;
        }
        const association = getProcessAssociationValue(processKey);
        await createDiscussionComment(api, {
          shipment: association,
          shipment_id: getProcessForeignKeyValue(processKey, association),
          text: normalizedText || ' ',
          attachment: attachmentIds,
        });
      }, attempt);
      if (processKeyRef.current === processKey) await loadLatest('send');
    } catch (err) {
      if (processKeyRef.current === processKey) setSendError(getErrorText(err, 'Не удалось отправить сообщение.'));
    }
  }

  return {
    ...feed,
    sendError,
    dismissSendError: () => setSendError(undefined),
    workspaceApi,
    refresh: () => loadLatest('poll'),
    canSubmit,
    submit,
    selectFiles,
    removeFile,
    deleteComment,
    loadPrevious: () => loadLatest('previous'),
  };
}
