/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { Alert, App, Button, Empty, Flex, Input, Radio, Spin, Typography } from 'antd';
import React from 'react';
import { useProcessForward, type ForwardItem, type Content } from '../model/useProcessForward';

interface Props {
  chatId: string;
  items: ForwardItem[];
  content: Content;
  requestId: string;
  sending: boolean;
  setSending(value: boolean): void;
  onClose(): void;
  onSent(): void;
}

export function ForwardToProcessPanel({
  chatId,
  items,
  content,
  requestId,
  sending,
  setSending,
  onClose,
  onSent,
}: Partial<Props>) {
  if (
    !chatId ||
    !content ||
    !items?.length ||
    !requestId ||
    sending === undefined ||
    !setSending ||
    !onClose ||
    !onSent
  )
    return null;
  return <ChooseProcess {...{ chatId, items, content, requestId, sending, setSending, onClose, onSent }} />;
}

function ChooseProcess({ chatId, items, content, requestId, sending, setSending, onClose, onSent }: Props) {
  const { message } = App.useApp();
  const { query, search, choices, target, setTarget, preview, invalid, error, retry, send } = useProcessForward(
    chatId,
    items,
    content,
    requestId,
  );
  async function submit() {
    if (!target || !preview || sending || error) return;
    setSending(true);
    try {
      const number = await send();
      if (number) {
        message.success('Переслано в обсуждение процесса №' + number);
        onSent();
      }
    } catch {
      message.error('Не удалось подтвердить отправку. Повторите попытку в этом окне.');
    } finally {
      setSending(false);
    }
  }
  return (
    <Flex vertical gap={12}>
      {error ? (
        <Alert type="error" showIcon message={error} action={<Button onClick={retry}>Обновить</Button>} />
      ) : (
        <>
          {!preview && <Spin aria-label="Проверка сообщений" />}
          <Input
            aria-label="Номер процесса"
            placeholder="Поиск по номеру процесса"
            inputMode="numeric"
            allowClear
            value={query}
            disabled={sending}
            onChange={(event) => search(event.target.value)}
          />
          {invalid ? (
            <Typography.Text type="danger">Введите номер процесса.</Typography.Text>
          ) : !choices ? (
            <Spin aria-label="Загрузка процессов" />
          ) : !choices.length ? (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description={query ? 'Доступный процесс не найден' : 'Введите номер доступного процесса'}
            />
          ) : (
            <Radio.Group
              aria-label="Выберите процесс"
              disabled={sending}
              value={target?.runId}
              onChange={(event) => setTarget(choices.find((item) => item.runId === event.target.value))}
              style={{ maxHeight: '22dvh', overflowY: 'auto' }}
            >
              {choices.map((item) => (
                <Radio key={item.runId} value={item.runId} style={{ display: 'flex', padding: '6px 0' }}>
                  Процесс №{item.processNumber}
                </Radio>
              ))}
            </Radio.Group>
          )}
        </>
      )}
      <Flex justify="end" gap={8}>
        <Button disabled={sending} onClick={onClose}>
          Отмена
        </Button>
        <Button type="primary" loading={sending} disabled={!target || !preview || !!error} onClick={submit}>
          Переслать
        </Button>
      </Flex>
    </Flex>
  );
}
