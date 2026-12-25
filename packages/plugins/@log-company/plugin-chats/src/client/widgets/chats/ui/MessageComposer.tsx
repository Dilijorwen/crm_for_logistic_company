/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { ConversationComposer, PendingFile, type MessageDraft } from '@log-company/plugin-communication-ui/client';
import { App } from 'antd';
import React from 'react';
import { ALLOWED_ATTACHMENT_EXTENSIONS, CHAT_LIMITS } from '../../../../shared/chatLimits';
import { useChatTranslation } from '../../../shared/lib';
import { errorMessage, type ChatMessage } from '../../../entities/chat';
import { MessageQuote, messageQuote } from './MessageQuote';

interface MessageComposerProps {
  disabled: boolean;
  onSend: (text: string, files: File[], replyId?: string) => Promise<void>;
  reply?: ChatMessage;
  currentUserId?: string;
  narrow?: boolean;
  draft: MessageDraft<File>;
}

export function MessageComposer({ disabled, onSend, reply, draft, currentUserId = '', narrow }: MessageComposerProps) {
  const { t } = useChatTranslation();
  const { message } = App.useApp();
  const { text, files, setFiles, sending } = draft;
  const chooseFiles = (selected: File[]) => {
    const next = [...files, ...selected];
    if (next.length > CHAT_LIMITS.maximumAttachmentsPerMessage) {
      message.error(t('attachments.tooMany', { count: CHAT_LIMITS.maximumAttachmentsPerMessage }));
      return;
    }
    if (next.some((file) => file.size > CHAT_LIMITS.maximumAttachmentSizeBytes)) {
      message.error(t('attachments.tooLarge'));
      return;
    }
    setFiles(() => next);
  };

  async function submit() {
    if (sending || disabled || (!text.trim() && !files.length)) return;
    try {
      await draft.send(() => (reply ? onSend(text, files, reply.id) : onSend(text, files)));
    } catch (requestError) {
      message.error(errorMessage(requestError, t('errors.sendFailed')));
    }
  }

  return (
    <ConversationComposer
      text={text}
      onChange={draft.changeText}
      sending={sending}
      canSend={!!text.trim() || files.length > 0}
      onSend={submit}
      disabled={disabled}
      placeholder={disabled ? t('chat.unavailable') : t('messages.placeholder')}
      inputLabel={t('messages.placeholder')}
      sendLabel={t('messages.send')}
      narrow={narrow}
      maxLength={CHAT_LIMITS.maximumMessageLength}
      accept={ALLOWED_ATTACHMENT_EXTENSIONS.map((extension) => '.' + extension).join(',')}
      onSelect={chooseFiles}
      reply={
        reply && {
          id: reply.id,
          cancel: () => draft.setReply(),
          content: <MessageQuote quote={messageQuote(reply)} currentUserId={currentUserId} />,
        }
      }
      attachments={
        files.length > 0 &&
        files.map((file, index) => (
          <PendingFile
            key={file.name + '-' + file.lastModified + '-' + index}
            name={file.name}
            size={file.size}
            disabled={sending}
            onRemove={() => setFiles((all) => all.filter((_, itemIndex) => itemIndex !== index))}
          />
        ))
      }
    />
  );
}
