/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { App, Button, Checkbox, Empty, Flex, Input, Modal, Spin, Typography, theme } from 'antd';
import { TeamOutlined, SearchOutlined } from '@ant-design/icons';
import { useAPIClient } from '@nocobase/client';
import React, { useState } from 'react';
import { CHAT_LIMITS } from '../../../../shared/chatLimits';
import { useChatTranslation } from '../../../shared/lib';
import {
  ChatAvatar,
  createDirectChat,
  createGroupChat,
  errorMessage,
  useChatUsers,
  type ChatListItem,
  type ChatType,
} from '../../../entities/chat';

interface CreateChatModalProps {
  open: boolean;
  initialType: ChatType;
  onClose: () => void;
  onCreated: (chat: ChatListItem) => void;
}

export function CreateChatModal({ open, initialType, onClose, onCreated }: CreateChatModalProps) {
  const { t } = useChatTranslation();
  const { message } = App.useApp();
  const { token } = theme.useToken();
  const api = useAPIClient();
  const [group, setGroup] = useState(initialType === 'group');
  const [title, setTitle] = useState('');
  const [query, setQuery] = useState('');
  const [ids, setIds] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const { users, loading, error, refresh } = useChatUsers(query, open);
  const limit = CHAT_LIMITS.maximumGroupParticipants - 1;
  async function submit(userId?: string) {
    if (saving || (!group && !userId) || (group && (!title.trim() || !ids.length || ids.length > limit))) return;
    setSaving(true);
    try {
      const chat = userId ? await createDirectChat(api, userId) : await createGroupChat(api, title.trim(), ids);
      onCreated(chat);
      onClose();
    } catch (requestError) {
      message.error(errorMessage(requestError, t('errors.createFailed')));
    } finally {
      setSaving(false);
    }
  }
  return (
    <Modal
      open={open}
      title={group ? 'Новый групповой чат' : t('chat.new')}
      onCancel={() => {
        if (!saving) onClose();
      }}
      confirmLoading={saving}
      cancelButtonProps={{ disabled: saving }}
      onOk={() => submit()}
      okText="Создать группу"
      cancelText="Отмена"
      okButtonProps={{ disabled: !title.trim() || !ids.length }}
      footer={group ? undefined : null}
      width={440}
    >
      <Flex vertical gap={12} style={{ paddingTop: 10 }}>
        {group ? (
          <label>
            <Typography.Text strong>Название группы</Typography.Text>
            <Input
              aria-label="Название группы"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              style={{ marginTop: 6 }}
              disabled={saving}
              maxLength={CHAT_LIMITS.maximumGroupTitleLength}
              placeholder="Например, «Доставка в Находку»"
            />
          </label>
        ) : (
          <Button
            type="primary"
            ghost
            disabled={saving}
            icon={<TeamOutlined />}
            onClick={() => {
              setGroup(true);
              setQuery('');
            }}
          >
            Создать группу
          </Button>
        )}
        <Typography.Text type="secondary" aria-live="polite">
          {group
            ? ids.length
              ? 'Участников с вами: ' + (ids.length + 1) + ' из ' + CHAT_LIMITS.maximumGroupParticipants
              : 'Вы уже в группе. Выберите хотя бы одного коллегу.'
            : t('chat.direct')}
        </Typography.Text>
        <Input
          prefix={<SearchOutlined />}
          allowClear
          maxLength={CHAT_LIMITS.maximumUserSearchQueryLength}
          placeholder={t('members.search')}
          aria-label={t('members.search')}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <Flex vertical style={{ maxHeight: '40dvh', overflowY: 'auto' }} gap={4}>
          {loading ? (
            <Spin aria-label={t('common.loading')} />
          ) : error ? (
            <>
              <Typography.Text type="danger">{t('errors.loadUsers')}</Typography.Text>
              <Button onClick={refresh}>Повторить</Button>
            </>
          ) : !users.length ? (
            <Empty description="Пользователи не найдены" />
          ) : (
            users.map((user) => {
              const checked = ids.includes(user.id);
              const content = (
                <Flex align="center" gap={12} style={{ minWidth: 0 }}>
                  <ChatAvatar name={user.name} identity={user.id} size={36} />
                  <Typography.Text ellipsis={{ tooltip: user.name }}>{user.name}</Typography.Text>
                </Flex>
              );
              return group ? (
                <label
                  key={user.id}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    justifyContent: 'space-between',
                    cursor: 'pointer',
                    padding: '8px 10px',
                    background: checked ? token.colorPrimaryBg : undefined,
                    borderRadius: 8,
                  }}
                >
                  {content}
                  <Checkbox
                    aria-label={user.name}
                    checked={checked}
                    disabled={saving || (!checked && ids.length >= limit)}
                    onChange={() =>
                      setIds((current) => (checked ? current.filter((id) => id !== user.id) : [...current, user.id]))
                    }
                  />
                </label>
              ) : (
                <Button
                  key={user.id}
                  type="text"
                  style={{ justifyContent: 'flex-start', height: 52, paddingInline: 10 }}
                  disabled={saving}
                  onClick={() => submit(user.id)}
                >
                  {content}
                </Button>
              );
            })
          )}
        </Flex>
      </Flex>
    </Modal>
  );
}
