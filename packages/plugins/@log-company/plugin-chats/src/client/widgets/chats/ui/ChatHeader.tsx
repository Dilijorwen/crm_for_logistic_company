/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import {
  ArrowLeftOutlined,
  DeleteOutlined,
  EditOutlined,
  TeamOutlined,
  FolderOpenOutlined,
  EllipsisOutlined,
} from '@ant-design/icons';
import { App, Button, Dropdown, Flex, Tooltip, Typography, theme, type MenuProps } from 'antd';
import React from 'react';
import { useChatTranslation } from '../../../shared/lib';
import { ChatAvatar, type ChatDetails } from '../../../entities/chat';

interface ChatHeaderProps {
  chat: ChatDetails;
  showBack: boolean;
  onBack: () => void;
  onManageMembers: () => void;
  onEditTitle: () => void;
  onDelete: () => Promise<void>;
  onFiles: () => void;
  deleting: boolean;
}

export function ChatHeader({
  chat,
  showBack,
  onBack,
  onManageMembers,
  onEditTitle,
  onDelete,
  onFiles,
  deleting,
}: ChatHeaderProps) {
  const { t } = useChatTranslation();
  const { token } = theme.useToken();
  const { modal } = App.useApp();
  const group = chat.type === 'group';
  const count = group ? chat.members.filter((member) => !member.deleted && !member.leftAt).length : 0;
  const items: MenuProps['items'] = [];
  if (group) {
    items.push({ key: 'members', icon: <TeamOutlined />, label: t('members.manage'), onClick: onManageMembers });
    if (chat.canManageMembers)
      items.push({ key: 'edit', icon: <EditOutlined />, label: t('chat.editTitle'), onClick: onEditTitle });
  }
  if (chat.canDeleteChat) {
    items.push({
      key: 'delete',
      danger: true,
      icon: <DeleteOutlined />,
      label: 'Удалить чат',
      onClick: () => {
        modal.confirm({
          title: 'Удалить чат для всех участников?',
          content: 'Сообщения и вложения чата станут недоступны.',
          okText: 'Удалить',
          okButtonProps: { danger: true },
          cancelText: 'Отмена',
          onOk: onDelete,
        });
      },
    });
  }
  return (
    <Flex
      align="center"
      gap={showBack ? 4 : 12}
      style={{
        padding: showBack ? '10px 6px' : '14px 20px',
        borderBottom: '1px solid ' + token.colorBorderSecondary,
        flexShrink: 0,
      }}
    >
      {showBack ? (
        <Button type="text" icon={<ArrowLeftOutlined />} onClick={onBack} aria-label={t('common.back')} />
      ) : null}
      <ChatAvatar name={chat.title} group={group} identity={group ? chat.id : chat.peerId} size={showBack ? 36 : 44} />
      <div style={{ flex: 1, minWidth: 0, paddingInlineStart: showBack ? 4 : 0 }}>
        <Typography.Title
          level={5}
          ellipsis={{ tooltip: chat.title }}
          style={{ margin: 0, fontSize: showBack ? 16 : 18 }}
        >
          {chat.title}
        </Typography.Title>
        <Typography.Text type="secondary" style={{ fontSize: 13 }}>
          {group ? 'Участников: ' + count : chat.unavailable ? t('users.deleted') : t('chat.direct')}
        </Typography.Text>
      </div>
      <Tooltip title="Вложения чата">
        <Button type="text" icon={<FolderOpenOutlined />} aria-label="Вложения чата" onClick={onFiles} />
      </Tooltip>
      {items.length ? (
        <Dropdown trigger={['click']} menu={{ items }} placement="bottomRight">
          <Button type="text" icon={<EllipsisOutlined />} aria-label="Действия с чатом" loading={deleting} />
        </Dropdown>
      ) : null}
    </Flex>
  );
}
