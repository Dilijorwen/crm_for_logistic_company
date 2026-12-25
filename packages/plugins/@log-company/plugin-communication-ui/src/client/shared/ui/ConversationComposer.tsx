/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { CloseOutlined, RollbackOutlined, SendOutlined } from '@ant-design/icons';
import { Button, Flex, Input, theme, Tooltip } from 'antd';
import React, { useEffect, useRef, useState } from 'react';
import { AttachButton, FileInput } from './FileSelection';

interface ComposerProps {
  text: string;
  editorProps?: Pick<
    React.TextareaHTMLAttributes<HTMLTextAreaElement>,
    'onSelect' | 'onBlur' | 'onKeyDown' | 'aria-autocomplete' | 'aria-controls' | 'aria-activedescendant'
  >;
  editorRef?: React.RefObject<React.ComponentRef<typeof Input.TextArea>>;
  onChange(text: string): void;
  canSend: boolean;
  sending: boolean;
  onSend(): Promise<void>;
  onSelect(files: File[]): void;
  attachments?: React.ReactNode;
  accept?: string;
  maxLength?: number;
  disabled?: boolean;
  narrow?: boolean;
  placeholder?: string;
  inputLabel?: string;
  sendLabel?: string;
  reply?: { id: string; content: React.ReactNode; cancel(): void };
}

export function ConversationComposer({
  text,
  editorProps,
  editorRef,
  onChange,
  onSend,
  canSend,
  sending,
  onSelect,
  attachments,
  accept,
  maxLength,
  disabled,
  narrow,
  placeholder = 'Написать сообщение…',
  inputLabel = 'Сообщение',
  sendLabel = 'Отправить',
  reply,
}: ComposerProps) {
  const { token } = theme.useToken();
  const inputRef = useRef<HTMLInputElement>(null);
  const defaultEditor = useRef<React.ComponentRef<typeof Input.TextArea>>(null);
  const editor = editorRef ?? defaultEditor;
  const row = useRef<HTMLDivElement>(null);
  const [compact, setCompact] = useState(false);
  useEffect(() => {
    if (reply?.id) editor.current?.focus();
  }, [reply?.id, editor]);
  useEffect(() => {
    if (!row.current || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => setCompact(entry.contentRect.width < 460));
    observer.observe(row.current);
    return () => observer.disconnect();
  }, []);

  const blocked = disabled || sending || !canSend;
  function submit() {
    if (blocked) return;
    editor.current?.focus();
    return onSend();
  }

  return (
    <div
      style={{
        borderTop: '1px solid ' + token.colorBorderSecondary,
        background: token.colorBgContainer,
        padding: 'var(--chat-gutter, 12px)',
        paddingInlineEnd: 'var(--chat-composer-end, 12px)',
        flexShrink: 0,
        minWidth: 0,
      }}
    >
      {reply && (
        <Flex align="center" gap={12} style={{ marginBottom: 10 }}>
          <RollbackOutlined style={{ color: token.colorPrimary }} />
          {reply.content}
          <Button type="text" aria-label="Отменить ответ" icon={<CloseOutlined />} onClick={reply.cancel} />
        </Flex>
      )}
      {attachments && (
        <Flex wrap gap={token.marginXXS} style={{ marginBottom: token.marginXS, maxHeight: '25vh', overflowY: 'auto' }}>
          {attachments}
        </Flex>
      )}
      <Flex ref={row} gap={token.marginXS} align="flex-end">
        <FileInput ref={inputRef} accept={accept} onSelect={onSelect} />
        <Tooltip title="Прикрепить файл">
          <AttachButton disabled={disabled} onClick={() => inputRef.current?.click()} style={{ flexShrink: 0 }} />
        </Tooltip>
        <Input.TextArea
          {...editorProps}
          ref={editor}
          value={text}
          onChange={(event) => onChange(event.target.value)}
          style={{ minWidth: 0, flex: 1, fontSize: 16 }}
          placeholder={placeholder}
          aria-label={inputLabel}
          disabled={disabled}
          maxLength={maxLength}
          autoSize={{ minRows: 1, maxRows: 5 }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.keyCode === 229) return;
            editorProps?.onKeyDown?.(event);
            if (event.defaultPrevented) return;
            if (event.key === 'Escape' && reply) reply.cancel();
            if (event.key === 'Enter' && !event.shiftKey) {
              event.preventDefault();
              if (!event.repeat) return submit();
            }
          }}
        />
        <Button
          type="primary"
          icon={<SendOutlined />}
          loading={sending}
          disabled={blocked}
          style={{ flexShrink: 0 }}
          onClick={submit}
          aria-label={sendLabel}
        >
          {compact || narrow ? null : sendLabel}
        </Button>
      </Flex>
    </div>
  );
}
