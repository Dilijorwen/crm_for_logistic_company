/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { DropdownVisibleContext, SchemaSettingsItem, useCurrentUserContext } from '@nocobase/client';
import { Alert, Button, Flex, Modal, Popconfirm, Spin, Typography } from 'antd';
import React, { useContext, useState } from 'react';
import { LINK_MINUTES } from '../../../../shared/telegram';
import { useTelegram } from '../model/useTelegram';

export function TelegramMenu() {
  const dropdown: { setVisible?: (visible: boolean) => void } | null = useContext(DropdownVisibleContext);
  const [open, setOpen] = useState(false);
  const user = useCurrentUserContext();
  function show() {
    dropdown?.setVisible?.(false);
    setOpen(true);
  }
  return (
    <>
      <SchemaSettingsItem title="Telegram" eventKey="logCompanyTelegram" onClick={show} />
      {open && (
        <Modal open title="Telegram" footer={null} onCancel={() => setOpen(false)}>
          <TelegramSettings key={user?.data?.data?.id} />
        </Modal>
      )}
    </>
  );
}

export function TelegramSettings() {
  const { status, invitation, loading, error, run } = useTelegram();
  if (!status && loading) return <Spin aria-label="Проверяем подключение" />;
  return (
    <Flex vertical gap="middle" aria-live="polite">
      {error && <Alert type="error" message={error} showIcon />}
      {status?.requiresReconnect ? (
        <Alert
          type="warning"
          message="Нужно заново подключить Telegram"
          description="Бот сменился или прежнюю привязку нельзя подтвердить. Доставка приостановлена. Отключите старую привязку и подключите Telegram заново. При отключении очередь доставки будет очищена."
          showIcon
        />
      ) : status?.linked ? (
        <>
          <Alert type="success" message="Telegram подключён" showIcon />
          <Typography.Text>
            Бот{status.botUsername && ` @${status.botUsername}`} пересылает заголовок и текст новых уведомлений CRM в
            ваш личный чат.
          </Typography.Text>
          <Typography.Text>
            В этот же чат приходят новые сообщения из личных и групповых чатов CRM. Чтобы ответить, выберите «Ответить»
            на нужном сообщении в Telegram и отправьте текст, фото или файл до 20 МБ.
          </Typography.Text>
          {!status.available && (
            <Alert type="warning" message="Бот временно недоступен. Доставка приостановлена." showIcon />
          )}
        </>
      ) : invitation ? (
        <>
          <Typography.Text>
            Откройте личный чат с ботом и нажмите «Старт». Ссылка действует {LINK_MINUTES} минут. Не пересылайте её
            другим людям.
          </Typography.Text>
          <Button type="primary" href={invitation.url} target="_blank" rel="noopener noreferrer">
            Открыть @{invitation.botUsername}
          </Button>
          <Button loading={loading} onClick={() => run('cancel')}>
            Отменить привязку
          </Button>
        </>
      ) : status?.available ? (
        <>
          <Typography.Text>
            После подключения бот @{status.botUsername} будет присылать в Telegram новые уведомления и сообщения из
            личных и групповых чатов CRM вместе с вложениями. В ответ можно отправлять текст, фото и файлы.
          </Typography.Text>
          <Button type="primary" loading={loading} onClick={() => run('issue')}>
            Подключить Telegram
          </Button>
        </>
      ) : (
        <>
          {status && <Alert type="warning" message="Бот пока недоступен. Обратитесь к администратору CRM." showIcon />}
          <Button loading={loading} onClick={() => run('status')}>
            Проверить ещё раз
          </Button>
        </>
      )}
      {(status?.linked || status?.requiresReconnect) && (
        <Popconfirm
          title="Отключить Telegram от вашего профиля?"
          okText="Отключить"
          cancelText="Отмена"
          onConfirm={() => run('disconnect')}
        >
          <Button danger loading={loading}>
            Отключить Telegram
          </Button>
        </Popconfirm>
      )}
    </Flex>
  );
}
