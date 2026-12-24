/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { useAPIClient } from '@nocobase/client';
import { App } from 'antd';
import { useState } from 'react';
import { CHAT_LIMITS } from '../../../../shared/chatLimits';
import { downloadChatAttachments, errorMessage, type ChatMessage, type ChatAttachment } from '../../../entities/chat';

export interface SelectedMessage {
  message: ChatMessage;
  files: ChatAttachment[];
  whole: boolean;
}

// A whole message includes the caption. A list of file IDs never includes it.
type Selection = Map<string, true | string[]>;

export function useChatSelection(messages: ChatMessage[]) {
  const api = useAPIClient();
  const { message: notice } = App.useApp();
  const [selection, setSelection] = useState<Selection>(new Map());
  const [forward, setForward] = useState<SelectedMessage[]>([]);
  const [downloading, setDownloading] = useState(false);
  const selected: SelectedMessage[] = [];
  for (const message of messages) {
    const value = selection.get(message.id);
    if (!value || message.deletedAt || message.messageType === 'system') continue;
    const files = value === true ? message.attachments : message.attachments.filter((file) => value.includes(file.id));
    if (value === true || files.length) selected.push({ message, files, whole: value === true });
  }
  const files = selected.flatMap((item) => item.files);
  const count = selected.reduce((sum, item) => sum + (item.whole ? 1 : item.files.length), 0);

  function clear() {
    setSelection(new Map());
  }

  function toggle(message: ChatMessage, file?: ChatAttachment) {
    if (downloading || message.deletedAt || message.messageType === 'system') return;
    const next = new Map(selection);
    const value = next.get(message.id);
    if (file) {
      const current = value === true ? message.attachments.map((item) => item.id) : value || [];
      const ids = current.includes(file.id) ? current.filter((id) => id !== file.id) : [...current, file.id];
      if (ids.length) next.set(message.id, ids);
      else next.delete(message.id);
    } else if (value === true) next.delete(message.id);
    else next.set(message.id, true);
    setSelection(next);
  }

  function withinLimits(attachments: ChatAttachment[], total = 0) {
    if (Math.max(total, attachments.length) > CHAT_LIMITS.maximumSelection) {
      notice.warning('Выберите не более 50 сообщений и 50 файлов');
      return false;
    }
    if (attachments.reduce((sum, item) => sum + item.size, 0) > CHAT_LIMITS.maximumSelectionBytes) {
      notice.warning('Выберите файлы общим размером до 250 МБ');
      return false;
    }
    return true;
  }

  function openForward(items: SelectedMessage[]) {
    if (
      items.length &&
      withinLimits(
        items.flatMap((item) => item.files),
        items.length,
      )
    )
      setForward(items);
  }

  async function download(attachments: ChatAttachment[]) {
    if (downloading || !attachments.length || !withinLimits(attachments)) return;
    setDownloading(true);
    try {
      await downloadChatAttachments(api, attachments);
      clear();
    } catch (error) {
      notice.error(errorMessage(error, 'Не удалось скачать вложения. Повторите попытку.'));
    } finally {
      setDownloading(false);
    }
  }

  return {
    selected,
    count,
    files,
    clear,
    toggle,
    forward,
    openForward,
    closeForward: () => setForward([]),
    download,
    downloading,
  };
}
export type ChatSelection = ReturnType<typeof useChatSelection>;
