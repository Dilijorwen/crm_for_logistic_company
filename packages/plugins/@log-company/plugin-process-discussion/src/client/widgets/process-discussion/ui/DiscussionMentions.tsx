/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { Input, theme, message } from 'antd';
import React, { useEffect, useId, useRef, useState } from 'react';
import { mentionKey, type MentionOption, unavailableLabel } from '../../../../shared/discussionMentions';
import type { WorkspaceDiscussionApi, WorkspaceDiscussionMessage } from '../../../entities/discussion';
import { mentionQuery, taggedDraft, updateTags, type MentionDraft } from '../model/discussionMentions';

interface Editor {
  text: string;
  metadata?: MentionDraft;
  changeText(text: string, metadata?: MentionDraft): void;
}

const kinds = { user: 'Сотрудник', run: 'Машина', shipment: 'Карточка ДТ', cargo: 'Заказ Карго' };

export function useMentionPicker(api: WorkspaceDiscussionApi, runId: string | number | undefined, draft: Editor) {
  const { token } = theme.useToken();
  const id = useId();
  const editorRef = useRef<React.ComponentRef<typeof Input.TextArea>>(null);
  const [active, setActive] = useState<ReturnType<typeof mentionQuery>>();
  const [index, setIndex] = useState(0);
  const [result, setResult] = useState<{ query: string; options: MentionOption[]; failed?: boolean }>();
  const tags = draft.metadata?.tags ?? [];
  const query = active?.query;
  const options = result?.query === query ? result?.options : undefined;
  const visible = !!active && draft.text.slice(active.offset, active.caret) === '@' + active.query;
  const optionId = id + '-' + index;
  useEffect(() => {
    if (runId == null || query == null) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const items = await api.mentionOptions(runId, query);
        if (!cancelled) setResult({ query, options: items });
      } catch {
        if (!cancelled) setResult({ query, options: [], failed: true });
      }
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [api, query, runId]);

  useEffect(() => {
    if (visible && options?.length) document.getElementById(optionId)?.scrollIntoView?.({ block: 'nearest' });
  }, [visible, options, optionId]);

  function track(text: string, caret: number, updated = tags) {
    const next = mentionQuery(text, caret, updated);
    if (next?.query !== query) {
      setResult(undefined);
      setIndex(0);
    }
    setActive(next);
  }

  function changeText(text: string) {
    const caret = editorRef.current?.resizableTextArea?.textArea.selectionStart ?? text.length;
    const updated = updateTags(tags, draft.text, text, caret);
    draft.changeText(text, taggedDraft(updated));
    track(text, caret, updated);
  }

  function select(option: MentionOption) {
    if (!active || !visible) return;
    const { offset, caret } = active;
    const insertion = '@' + option.label + ' ';
    const text = draft.text.slice(0, offset) + insertion + draft.text.slice(caret);
    const position = offset + insertion.length;
    const updated = updateTags(tags, draft.text, text, position);
    draft.changeText(text, taggedDraft([...updated, { ...option, offset }].sort((a, b) => a.offset - b.offset)));
    setActive(undefined);
    setResult(undefined);
    requestAnimationFrame(() => {
      const field = editorRef.current?.resizableTextArea?.textArea;
      if (field && field.value === text) {
        field.focus();
        field.setSelectionRange(position, position);
      }
    });
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (!visible || event.shiftKey) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      setActive(undefined);
    } else if (event.key === 'Enter' || (event.key === 'Tab' && options?.length)) {
      event.preventDefault();
      if (!event.repeat && options?.[index]) select(options[index]);
    } else if (options?.length && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      event.preventDefault();
      setIndex((index + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length);
    }
  }

  const editorProps = {
    onKeyDown,
    onSelect(event: React.SyntheticEvent<HTMLTextAreaElement>) {
      const field = event.currentTarget;
      if (field.value === draft.text && field.selectionStart !== active?.caret)
        track(field.value, field.selectionStart);
    },
    onBlur: () => setActive(undefined),
    'aria-autocomplete': 'list' as const,
    'aria-controls': visible ? id : undefined,
    'aria-activedescendant': visible && options?.[index] ? optionId : undefined,
  };
  const menu = visible && (
    <div style={{ position: 'relative', flexShrink: 0 }}>
      <div
        id={id}
        role="listbox"
        aria-label="Упоминания"
        style={{
          position: 'absolute',
          bottom: 0,
          insetInline: 8,
          maxHeight: 'min(260px, 30dvh)',
          overflowY: 'auto',
          zIndex: 2,
          boxShadow: token.boxShadowSecondary,
          borderRadius: token.borderRadiusLG,
          background: token.colorBgElevated,
          padding: 4,
        }}
      >
        {!options?.length && (
          <div role="status" style={{ padding: 10, color: token.colorTextSecondary }}>
            {!options ? 'Поиск…' : result?.failed ? 'Не удалось загрузить список' : 'Совпадений нет'}
          </div>
        )}
        {options?.map((option, i) => (
          <div
            key={mentionKey(option)}
            id={id + '-' + i}
            role="option"
            aria-selected={i === index}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => select(option)}
            style={{
              padding: '6px 10px',
              cursor: 'pointer',
              borderRadius: token.borderRadius,
              overflowWrap: 'anywhere',
              background: i === index ? token.colorPrimaryBg : undefined,
            }}
          >
            <strong>{option.label}</strong>{' '}
            <span style={{ color: token.colorTextSecondary, fontSize: 13 }}>
              {kinds[option.type]}
              {option.detail ? ' · ' + option.detail : ''}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
  return {
    menu,
    props: { editorRef, editorProps, onChange: changeText, placeholder: 'Сообщение или @ для упоминания…' },
  };
}

export function MentionText({
  item,
  api,
  refresh,
}: {
  item: WorkspaceDiscussionMessage;
  api: WorkspaceDiscussionApi;
  refresh(): Promise<boolean>;
}) {
  const { token } = theme.useToken();
  const text = item.text ?? '';
  async function open(offset: number) {
    if (item.runId == null) return;
    const tab = window.open('about:blank', '_blank');
    if (!tab) {
      message.warning('Разрешите открывать карточки в новой вкладке.');
      return;
    }
    tab.opener = null;
    try {
      const url = await api.openMention(item.runId, item.id, offset);
      if (!url.startsWith('/admin/')) throw new Error(unavailableLabel);
      tab.location.replace(url);
    } catch {
      tab.close();
      message.warning(unavailableLabel);
      await refresh();
    }
  }
  let start = 0;
  const nodes: React.ReactNode[] = [];
  for (const { type, label, offset } of item.mentions ?? []) {
    nodes.push(text.slice(start, offset));
    if (!type)
      nodes.push(
        <span key={offset} style={{ color: token.colorTextSecondary }}>
          {unavailableLabel}
        </span>,
      );
    else if (type === 'user')
      nodes.push(
        <strong key={offset} style={{ color: token.colorPrimaryText }}>
          @{label}
        </strong>,
      );
    else
      nodes.push(
        <button
          key={offset}
          type="button"
          onClick={() => open(offset)}
          title="Открыть в новой вкладке"
          style={{
            color: token.colorLink,
            cursor: 'pointer',
            background: 'none',
            border: 0,
            padding: 0,
            font: 'inherit',
            textDecoration: 'underline',
            overflowWrap: 'anywhere',
          }}
        >
          @{label}
        </button>,
      );
    start = offset + 1;
  }
  return (
    <>
      {nodes}
      {text.slice(start)}
    </>
  );
}
