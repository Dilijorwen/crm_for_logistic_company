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
import { message, type UploadProps } from 'antd';
import type { UploadFile } from 'antd/es/upload/interface';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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

function getUploadedAttachments(fileList: UploadFile[]) {
  return fileList
    .filter((file) => file.status === 'done')
    .map((file) => getUploadedAttachment(file))
    .filter((file): file is AttachmentRecord => !!file?.id);
}

function getUploadedAttachment(file: UploadFile) {
  const response = asRecord(file.response);
  const attachment = asRecord(response.data ?? file.response);
  return Object.keys(attachment).length ? (attachment as AttachmentRecord) : undefined;
}

export function useDiscussionThread(processKey: ProcessResourceKey | undefined, workspaceEntity?: 'run' | 'shipment') {
  const api = useAPIClient();
  const workspaceApi = useMemo(() => new WorkspaceDiscussionApi(api), [api]);
  const { setError, loadLatest, removeFromList, ...feed } = useDiscussionMessages(
    workspaceApi,
    processKey,
    workspaceEntity,
  );
  const processKeyRef = useRef<ProcessResourceKey | undefined>(processKey);
  const [submitting, setSubmitting] = useState(false);
  const [text, setText] = useState('');
  const editVersion = useRef(0);
  const [fileList, setFileList] = useState<UploadFile[]>([]);
  const [removingFileUid, setRemovingFileUid] = useState<string | null>(null);

  useEffect(() => {
    processKeyRef.current = processKey;
    setText('');
    setFileList([]);
    setRemovingFileUid(null);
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

  const uploadRequest = useCallback<NonNullable<UploadProps['customRequest']>>(
    async (options) => {
      const { file, onError, onProgress, onSuccess } = options;
      const formData = new FormData();
      formData.append('file', file);
      formData.append(PROCESS_DISCUSSION_ATTACHMENT_PURPOSE_FIELD, PROCESS_DISCUSSION_ATTACHMENT_PURPOSE);
      try {
        const response = await api.request({
          url: `attachments:create?attachmentField=shipment_comments.${ATTACHMENT_FIELD}`,
          method: 'post',
          data: formData,
          onUploadProgress: ({ total, loaded }) => {
            if (total) {
              onProgress?.({ percent: Math.round((loaded / total) * 100) }, file);
            }
          },
        });
        onSuccess?.({ data: response?.data?.data }, file);
      } catch (err) {
        onError?.(err instanceof Error ? err : new Error('Не удалось загрузить вложение'));
      }
    },
    [api],
  );

  const removeFile = useCallback(
    async (file: UploadFile) => {
      const uploadedAttachment = getUploadedAttachment(file);
      if (!uploadedAttachment?.id) {
        setFileList((current) => current.filter((item) => item.uid !== file.uid));
        return;
      }

      setRemovingFileUid(file.uid);
      try {
        await api.request({
          url: 'processDiscussionAttachments:discard',
          method: 'post',
          data: { attachmentId: uploadedAttachment.id },
        });
        setFileList((current) => current.filter((item) => item.uid !== file.uid));
      } catch (error) {
        console.warn('[process-discussion] Failed to remove attachment', error);
        message.warning(getErrorText(error, 'Не удалось удалить файл из хранилища. Повторите попытку.'));
      } finally {
        setRemovingFileUid(null);
      }
    },
    [api],
  );

  const uploading = fileList.some((file) => file.status === 'uploading');
  const hasUploadError = fileList.some((file) => file.status === 'error');
  const uploadedAttachments = useMemo(() => getUploadedAttachments(fileList), [fileList]);
  const canSubmit =
    (!!text.trim() || uploadedAttachments.length > 0) &&
    !uploading &&
    !submitting &&
    !hasUploadError &&
    removingFileUid === null;

  const send = useCallback(async () => {
    if (!canSubmit || isEmptyResourceKey(processKey)) {
      if (!text.trim() && uploadedAttachments.length === 0) {
        message.warning('Нельзя отправить пустое сообщение.');
      }
      return;
    }

    setSubmitting(true);
    const sentVersion = editVersion.current;
    const sentFiles = new Set(fileList.map((file) => file.uid));
    try {
      const normalizedText = text.trim();
      const attachmentIds = uploadedAttachments.map((file) => file.id);
      if (workspaceEntity === 'run') {
        await workspaceApi.send(processKey, normalizedText, attachmentIds);
      } else {
        const processAssociationValue = getProcessAssociationValue(processKey);
        const processForeignKeyValue = getProcessForeignKeyValue(processKey, processAssociationValue);
        await createDiscussionComment(api, {
          shipment: processAssociationValue,
          shipment_id: processForeignKeyValue,
          text: normalizedText || (attachmentIds.length ? ' ' : ''),
          attachment: attachmentIds,
        });
      }
      if (processKeyRef.current !== processKey) {
        return;
      }
      if (editVersion.current === sentVersion) setText('');
      setFileList((current) => current.filter((file) => !sentFiles.has(file.uid)));
      await loadLatest('send');
    } catch (err) {
      if (processKeyRef.current !== processKey) {
        return;
      }
      setError(getErrorText(err, 'Не удалось отправить сообщение.'));
    } finally {
      if (processKeyRef.current === processKey) {
        setSubmitting(false);
      }
    }
  }, [
    api,
    canSubmit,
    fileList,
    loadLatest,
    processKey,
    setError,
    text,
    uploadedAttachments,
    workspaceApi,
    workspaceEntity,
  ]);

  function changeText(value: string) {
    editVersion.current += 1;
    setText(value);
  }

  return {
    ...feed,
    text,
    changeText,
    submitting,
    canSubmit,
    submit: () => send().catch((error) => setError(getErrorText(error, 'Не удалось отправить сообщение.'))),
    fileList,
    setFileList,
    uploadRequest,
    removeFile,
    removingFileUid,
    deleteComment,
    loadPrevious: () => loadLatest('previous'),
  };
}
