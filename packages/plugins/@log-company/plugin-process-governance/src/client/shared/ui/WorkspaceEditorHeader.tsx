/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { ArrowLeftOutlined } from '@ant-design/icons';
import { Button, Typography, theme } from 'antd';
import React from 'react';
import './WorkspaceEditor.css';

interface HeaderProps {
  label: string;
  title: React.ReactNode;
  backLabel: string;
  onBack?: () => void;
  disabled?: boolean;
  actions?: React.ReactNode;
  paddingInline?: number;
}

export function WorkspaceEditorHeader({
  label,
  title,
  backLabel,
  onBack,
  disabled,
  actions,
  paddingInline,
}: HeaderProps) {
  const { token } = theme.useToken();
  return (
    <nav
      aria-label={label}
      style={{
        display: 'flex',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: token.marginSM,
        paddingTop: paddingInline ?? `var(--lc-inset, ${token.paddingXS}px)`,
        paddingBottom: token.paddingXS,
        paddingInline,
        background: token.colorBgLayout,
      }}
    >
      {onBack && (
        <Button type="text" icon={<ArrowLeftOutlined aria-hidden />} disabled={disabled} onClick={onBack}>
          {backLabel}
        </Button>
      )}
      {typeof title === 'string' ? (
        <Typography.Title
          level={4}
          style={{
            margin: 0,
            overflowWrap: 'anywhere',
            ...(onBack && {
              paddingInlineStart: token.paddingSM,
              borderInlineStart: '1px solid ' + token.colorBorderSecondary,
            }),
          }}
        >
          {title}
        </Typography.Title>
      ) : (
        title
      )}
      {actions && <div style={{ marginInlineStart: 'auto' }}>{actions}</div>}
    </nav>
  );
}
