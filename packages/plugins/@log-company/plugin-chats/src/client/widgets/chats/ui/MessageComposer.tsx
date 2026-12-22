/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { PaperClipOutlined, SendOutlined, CloseOutlined, RollbackOutlined } from '@ant-design/icons';
import { App, Button, Flex, Input, Tag, Tooltip, theme } from 'antd';
import React, { useRef, useState, useEffect } from 'react';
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
  onCancelReply?: (id: string) => void;
}

export function MessageComposer({
  disabled,
  onSend,
  reply,
  onCancelReply,
  currentUserId = '',
  narrow,
}: MessageComposerProps) {
  const { t } = useChatTranslation();
  const { message } = App.useApp();
  const { token } = theme.useToken();
  const inputRef = useRef<HTMLInputElement>(null);
  const editor = useRef<React.ComponentRef<typeof Input.TextArea>>(null);
  useEffect(() => {
    if (reply?.id) editor.current?.focus();
  }, [reply?.id]);
  const editVersion = useRef(0);
  const [text, setText] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [sending, setSending] = useState(false);

  const chooseFiles = (selected: FileList | null) => {
    const next = [...files, ...Array.from(selected || [])];
    if (next.length > CHAT_LIMITS.maximumAttachmentsPerMessage) {
      message.error(t('attachments.tooMany', { count: CHAT_LIMITS.maximumAttachmentsPerMessage }));
      return;
    }
    if (next.some((file) => file.size > CHAT_LIMITS.maximumAttachmentSizeBytes)) {
      message.error(t('attachments.tooLarge'));
      return;
    }
    setFiles(next);
    if (inputRef.current) inputRef.current.value = '';
  };

  const submit = async () => {
    if (sending || disabled || (!text.trim() && !files.length)) return;
    setSending(true);
    const sentVersion = editVersion.current;
    try {
      if (reply) {
        await onSend(text, files, reply.id);
        onCancelReply?.(reply.id);
      } else await onSend(text, files);
      editor.current?.focus();
      if (editVersion.current === sentVersion) setText('');
      setFiles((current) => current.filter((file) => !files.includes(file)));
    } catch (requestError) {
      message.error(errorMessage(requestError, t('errors.sendFailed')));
    } finally {
      setSending(false);
    }
  };

  return (
    <div
      style={{
        borderTop: `1px solid ${token.colorBorderSecondary}`,
        padding: 'var(--chat-gutter)',
        paddingInlineEnd: 'var(--chat-composer-end)',
        flexShrink: 0,
      }}
    >
      {reply ? (
        <Flex align="center" gap={12} style={{ marginBottom: 10 }}>
          <RollbackOutlined style={{ color: token.colorPrimary }} />
          <MessageQuote quote={messageQuote(reply)} currentUserId={currentUserId} />
          <Button
            type="text"
            aria-label="Отменить ответ"
            icon={<CloseOutlined />}
            onClick={() => onCancelReply?.(reply.id)}
          />
        </Flex>
      ) : null}
      {files.length ? (
        <Flex wrap gap={token.marginXXS} style={{ marginBottom: token.marginXS }}>
          {files.map((file, index) => (
            <Tag
              key={`${file.name}-${file.lastModified}-${index}`}
              closable={!sending}
              onClose={() => setFiles((all) => all.filter((_, itemIndex) => itemIndex !== index))}
            >
              {file.name}
            </Tag>
          ))}
        </Flex>
      ) : null}
      <Flex gap={token.marginXS} align="flex-end">
        <input
          ref={inputRef}
          type="file"
          hidden
          multiple
          accept={ALLOWED_ATTACHMENT_EXTENSIONS.map((extension) => `.${extension}`).join(',')}
          onChange={(event) => chooseFiles(event.target.files)}
        />
        <Tooltip title={t('attachments.add')}>
          <Button
            icon={<PaperClipOutlined style={{ fontSize: 21, color: disabled ? undefined : token.colorPrimary }} />}
            style={{ flexShrink: 0 }}
            disabled={disabled || sending}
            onClick={() => inputRef.current?.click()}
            aria-label={t('attachments.add')}
          />
        </Tooltip>
        <Input.TextArea
          ref={editor}
          style={{ minWidth: 0, flex: 1, fontSize: 16 }}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && reply) onCancelReply?.(reply.id);
          }}
          value={text}
          onChange={(event) => {
            editVersion.current += 1;
            setText(event.target.value);
          }}
          placeholder={disabled ? t('chat.unavailable') : t('messages.placeholder')}
          aria-label={t('messages.placeholder')}
          disabled={disabled}
          autoSize={{ minRows: 1, maxRows: 5 }}
          maxLength={CHAT_LIMITS.maximumMessageLength}
          onPressEnter={(event) => {
            if (!event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              submit();
            }
          }}
        />
        <Button
          type="primary"
          style={{ flexShrink: 0 }}
          icon={<SendOutlined />}
          loading={sending}
          disabled={disabled || (!text.trim() && !files.length)}
          onClick={submit}
          aria-label={t('messages.send')}
        >
          {narrow ? null : t('messages.send')}
        </Button>
      </Flex>
    </div>
  );
}
