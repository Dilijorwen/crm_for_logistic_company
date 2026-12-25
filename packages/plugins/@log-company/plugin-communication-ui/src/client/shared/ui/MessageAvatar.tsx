/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { TeamOutlined, UserOutlined } from '@ant-design/icons';
import { Avatar, theme } from 'antd';
import React from 'react';

const colors = ['blue', 'purple', 'cyan', 'volcano', 'magenta', 'green', 'geekblue', 'gold'] as const;

export function authorColor(token: ReturnType<typeof theme.useToken>['token'], key: string) {
  let hash = 0;
  for (const char of key) hash = (hash * 31 + char.charCodeAt(0)) | 0;
  const color = colors[Math.abs(hash) % colors.length];
  return { color: token[`${color}-9`], background: token[`${color}-2`] };
}

interface MessageAvatarProps {
  name: string;
  identity?: string | null;
  group?: boolean;
  size?: number;
}

export function MessageAvatar({ name, identity, group = false, size = 44 }: MessageAvatarProps) {
  const { token } = theme.useToken();
  const initials = name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => Array.from(part)[0])
    .join('')
    .toLocaleUpperCase();
  return (
    <Avatar
      aria-hidden
      size={size}
      style={{
        ...authorColor(token, identity || name),
        flexShrink: 0,
        fontWeight: 600,
        fontSize: group ? size / 2 : Math.round(size * 0.36),
      }}
      icon={group ? <TeamOutlined /> : !initials ? <UserOutlined /> : undefined}
    >
      {group ? null : initials}
    </Avatar>
  );
}
