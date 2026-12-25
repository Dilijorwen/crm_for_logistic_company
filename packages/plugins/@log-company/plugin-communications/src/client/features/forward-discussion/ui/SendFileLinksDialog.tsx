/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { ForwardToChatModal } from '@log-company/plugin-chats/client';
import { useAPIClient } from '@nocobase/client';
import { Alert, Button, Checkbox, Flex, Spin, Typography } from 'antd';
import React, { useEffect, useState } from 'react';

interface Source {
  kind: 'process' | 'run' | 'shipment' | 'document' | 'contracts' | 'permit_documents' | 'our_companies';
  id: string;
  ownerId?: string;
  companyId?: string;
}
interface Preview {
  files: { id: string; name: string; version: string }[];
  text?: string;
  version?: string;
}

interface Props {
  source?: Source;
  sources?: Source[];
  fileId?: string;
  onClose?(): void;
  onSent?(): void;
}
interface Choice extends Preview {
  source: Source;
  includeText: boolean;
  selected: string[];
}
export function SendFileLinksDialog(props: Props) {
  const { source, sources, fileId, onClose } = props;
  if ((!source && !sources?.length) || !onClose) return null;
  return <ChooseFiles key={JSON.stringify([source, sources, fileId])} {...props} onClose={onClose} />;
}

function ChooseFiles({ source, sources, fileId, onClose, onSent }: Props & { onClose(): void }) {
  const api = useAPIClient();
  const [choices, setChoices] = useState<Choice[]>([]);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState('');
  const [requestId] = useState(() =>
    Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join(''),
  );
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      const config = { signal: controller.signal, skipNotify: true };
      try {
        const records = sources ?? (source ? [source] : []);
        const rows = sources
          ? (
              await api.request<{ data: { items: Preview[] } }>({
                ...config,
                url: 'fileForwards:previewBatch',
                method: 'post',
                data: { sources },
              })
            ).data.data.items
          : [
              (
                await api.request<{ data: Preview }>({
                  ...config,
                  url: 'fileForwards:preview',
                  method: 'get',
                  params: source,
                })
              ).data.data,
            ];
        if (controller.signal.aborted) return;
        if (!rows.length || rows.length !== records.length) throw Error('Сообщения недоступны.');
        setChoices(
          rows.map((row, index) => {
            if ((!row.files.length && !row.text) || (fileId && !row.files.some((f) => f.id === fileId)))
              throw Error('Файл недоступен.');
            return {
              ...row,
              source: records[index],
              includeText: !fileId && !!row.text,
              selected: fileId ? [fileId] : !sources && row.text ? [] : row.files.map((file) => file.id),
            };
          }),
        );
      } catch {
        if (!controller.signal.aborted) setError('Не удалось проверить доступ. Обновите список или измените выбор.');
      }
    }
    load();
    return () => controller.abort();
  }, [api, source, sources, fileId, revision]);

  const items = choices
    .map((row) => ({
      source: row.source,
      files: row.files.filter((file) => row.selected.includes(file.id)).map(({ id, version }) => ({ id, version })),
      ...(row.includeText && { textVersion: row.version }),
    }))
    .filter((item) => item.files.length || item.textVersion);
  const count = items.reduce((sum, item) => sum + item.files.length, 0);
  const tooMany = count > 50 || items.some((item) => item.files.length > 10);
  function change(index: number, patch: Partial<Pick<Choice, 'includeText' | 'selected'>>) {
    setChoices((current) => current.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  }
  async function submit(chatId: string) {
    if (!items.length || tooMany) return false;
    const first = items[0];
    const textOnly = !sources && !first.files.length;
    const payload = sources ? { items } : textOnly ? { ...first.source, version: first.textVersion } : first;
    try {
      await api.request({
        url: textOnly ? 'discussionForwards:send' : 'fileForwards:send',
        method: 'post',
        data: { ...payload, chatId, requestId },
        skipNotify: true,
      });
      onSent?.();
      return true;
    } catch (error) {
      const status = (error as { response?: { status?: number } }).response?.status;
      if (status === 409 || status === 403) {
        setChoices([]);
        setError('Состав сообщения или доступ изменились. Проверьте выбор заново.');
      } else setError('Не удалось отправить. Повторите попытку.');
      return false;
    }
  }

  return (
    <ForwardToChatModal ready={!!items.length && !tooMany} withLinks onSubmit={submit} onClose={onClose}>
      <Flex vertical gap={10}>
        {error && (
          <Alert
            type="warning"
            message={error}
            action={
              !choices.length ? (
                <Button
                  onClick={() => {
                    setError('');
                    setRevision((n) => n + 1);
                  }}
                >
                  Обновить
                </Button>
              ) : undefined
            }
          />
        )}
        {choices.length ? (
          <Flex vertical gap={10} style={{ maxHeight: '30dvh', overflowY: 'auto', overflowWrap: 'anywhere' }}>
            {choices.map((row, index) => (
              <Flex vertical key={index} gap={4}>
                {choices.length > 1 && <Typography.Text strong>Сообщение {index + 1}</Typography.Text>}
                {row.text && (
                  <Checkbox
                    checked={row.includeText}
                    onChange={(event) => change(index, { includeText: event.target.checked })}
                  >
                    <span style={{ whiteSpace: 'pre-wrap' }}>{row.text}</span>
                  </Checkbox>
                )}
                {row.files.map((file) => {
                  const checked = row.selected.includes(file.id);
                  return (
                    <Checkbox
                      key={file.id}
                      checked={checked}
                      disabled={!checked && (row.selected.length >= 10 || count >= 50)}
                      onChange={(event) =>
                        change(index, {
                          selected: event.target.checked
                            ? [...row.selected, file.id]
                            : row.selected.filter((id) => id !== file.id),
                        })
                      }
                    >
                      {file.name}
                    </Checkbox>
                  );
                })}
              </Flex>
            ))}
          </Flex>
        ) : (
          !error && <Spin aria-label="Проверка доступа" />
        )}
        {tooMany && (
          <Typography.Text type="warning">
            Выберите до 10 файлов в каждом сообщении и до 50 файлов всего.
          </Typography.Text>
        )}
        {choices.length > 1 && <Typography.Text>Сообщений к отправке: {items.length}</Typography.Text>}
        <Typography.Text type="secondary">
          {count > 0 && 'Файлы откроются только у тех, кому они доступны. '}
          {items.some((item) => item.textVersion) && 'Текст сохранится у всех участников чата.'}
        </Typography.Text>
      </Flex>
    </ForwardToChatModal>
  );
}
