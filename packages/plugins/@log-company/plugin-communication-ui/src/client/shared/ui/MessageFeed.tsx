/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { Button, Empty, Flex, Spin, theme } from 'antd';
import dayjs from 'dayjs';
import React, { useLayoutEffect, useMemo, useRef } from 'react';

interface MessageFeedProps<T> {
  items: T[];
  getKey(item: T): string;
  isOwn(item: T): boolean;
  renderMessage(item: T): React.ReactNode;
  loading: boolean;
  loadingOlder: boolean;
  hasOlder: boolean;
  onLoadOlder(): Promise<boolean>;
  focusKey?: string;
  label?: string;
  emptyLabel?: string;
  olderLabel?: string;
}

function dateLabel(value: string | undefined, today: string) {
  if (!value) return;
  const date = dayjs(value);
  if (!date.isValid()) return;
  if (date.isSame(today, 'day')) return 'Сегодня';
  if (date.isSame(dayjs(today).subtract(1, 'day'), 'day')) return 'Вчера';
  return date.format('DD.MM.YYYY');
}

export function MessageFeed<T extends { createdAt?: string }>({
  items,
  getKey,
  isOwn,
  renderMessage,
  loading,
  loadingOlder,
  hasOlder,
  onLoadOlder,
  focusKey,
  label = 'Сообщения',
  emptyLabel = 'Сообщений пока нет',
  olderLabel = 'Загрузить предыдущие',
}: MessageFeedProps<T>) {
  const { token } = theme.useToken();
  const box = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  const lastKey = useRef<string>();
  const anchor = useRef<{ element: HTMLElement; top: number }>();
  const today = dayjs().format('YYYY-MM-DD');
  const dates = useMemo(() => items.map((item) => dateLabel(item.createdAt, today)), [items, today]);
  const last = items.at(-1);
  const newestKey = last && getKey(last);
  const own = !!last && isOwn(last);

  useLayoutEffect(() => {
    const viewport = box.current;
    if (!viewport || !content.current || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      if (atBottom.current && !anchor.current) viewport.scrollTop = viewport.scrollHeight;
    });
    observer.observe(viewport);
    observer.observe(content.current);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    const viewport = box.current;
    if (!viewport) return;
    const saved = anchor.current;
    if (saved && !loadingOlder) {
      if (viewport.contains(saved.element)) {
        viewport.scrollTop += saved.element.getBoundingClientRect().top - saved.top;
      }
      atBottom.current = viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight < 60;
      anchor.current = undefined;
    } else if (
      !saved &&
      newestKey !== lastKey.current &&
      (!lastKey.current || atBottom.current || (own && items.some((item) => getKey(item) === lastKey.current)))
    ) {
      atBottom.current = true;
      viewport.scrollTop = viewport.scrollHeight;
    }
    lastKey.current = newestKey;
  }, [newestKey, own, loadingOlder, items, getKey]);

  const focused = useRef<string>();
  useLayoutEffect(() => {
    if (!focusKey) {
      focused.current = undefined;
      return;
    }
    const viewport = box.current;
    if (!viewport || focused.current === focusKey) return;
    const target = Array.from(viewport.querySelectorAll<HTMLElement>('[data-message]')).find(
      (row) => row.dataset.message === focusKey,
    );
    if (!target) return;
    focused.current = focusKey;
    atBottom.current = false;
    viewport.scrollTop +=
      target.getBoundingClientRect().top -
      viewport.getBoundingClientRect().top -
      Math.max(0, (viewport.clientHeight - target.offsetHeight) / 2);
  }, [items, focusKey]);

  async function loadOlder() {
    if (loadingOlder || anchor.current) return;
    const element = content.current?.querySelector<HTMLElement>('[data-message]');
    if (element) anchor.current = { element, top: element.getBoundingClientRect().top };
    if (!(await onLoadOlder())) anchor.current = undefined;
  }

  return (
    <div
      ref={box}
      role="log"
      aria-live="polite"
      aria-label={label}
      aria-busy={loading || loadingOlder}
      onScroll={(event) => {
        const viewport = event.currentTarget;
        atBottom.current = viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight < 60;
      }}
      style={{
        overflowY: 'auto',
        overflowAnchor: 'none',
        flex: '1 1 auto',
        width: '100%',
        boxSizing: 'border-box',
        background: 'color-mix(in srgb, ' + token.colorBgLayout + ' 94%, ' + token.colorPrimary + ' 6%)',
        minWidth: 0,
        minHeight: 0,
        padding: 'var(--chat-gutter, 12px) var(--chat-gutter, 12px) var(--chat-history-bottom, 12px)',
      }}
    >
      <Flex ref={content} vertical gap={14}>
        {hasOlder && (
          <Button type="text" loading={loadingOlder} onClick={loadOlder}>
            {olderLabel}
          </Button>
        )}
        {!items.length &&
          (loading ? (
            <Spin aria-label="Загрузка сообщений" style={{ padding: 24 }} />
          ) : (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={emptyLabel} />
          ))}
        {items.map((item, index) => {
          const key = getKey(item);
          const date = dates[index];
          return (
            <React.Fragment key={key}>
              {date && (!index || date !== dates[index - 1]) && (
                <span
                  style={{
                    alignSelf: 'center',
                    color: token.colorTextSecondary,
                    background: token.colorBgContainer,
                    padding: '4px 14px',
                    borderRadius: 18,
                    fontSize: 13,
                  }}
                >
                  {date}
                </span>
              )}
              <Flex vertical data-message={key} style={{ minWidth: 0 }}>
                {renderMessage(item)}
              </Flex>
            </React.Fragment>
          );
        })}
      </Flex>
    </div>
  );
}
