/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { theme } from 'antd';
import React from 'react';
import './WorkspaceRegistryLayout.css';

export function WorkspaceRegistryLayout({ children, sidebar }: React.PropsWithChildren<{ sidebar?: React.ReactNode }>) {
  const { token } = theme.useToken();
  return (
    <div
      className="lc-workspace-layout"
      style={
        {
          '--lc-registry-gap': token.margin + 'px',
          '--lc-registry-inset': token.paddingSM + 'px',
          '--lc-registry-border': token.colorBorderSecondary,
          '--lc-registry-radius': token.borderRadiusLG + 'px',
          '--lc-registry-surface': token.colorBgContainer,
          '--lc-registry-muted': token.colorTextTertiary,
          '--lc-registry-small': token.fontSizeSM + 'px',
        } as React.CSSProperties
      }
    >
      <div className="lc-workspace-list">{children}</div>
      {sidebar}
    </div>
  );
}
