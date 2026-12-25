/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { AdminLayout, findRouteBySchemaUid, useAllAccessDesktopRoutes } from '@nocobase/client';
import React from 'react';
import { Link } from 'react-router-dom';
import { WORKSPACE_PATH, WORKSPACE_ROUTE_UID } from '../../../shared/workspace';

function WorkspaceLink({ children }: { children: React.ReactNode }) {
  const { allAccessRoutes } = useAllAccessDesktopRoutes();
  const workspace = findRouteBySchemaUid(WORKSPACE_ROUTE_UID, allAccessRoutes);
  return (
    <Link to={workspace ? WORKSPACE_PATH : '/admin'} title={workspace ? 'Процессы' : 'Главная'}>
      {children}
    </Link>
  );
}

function linkBrand(logo: React.ReactNode) {
  if (!React.isValidElement<React.PropsWithChildren>(logo) || logo.type !== 'div') return logo;
  // NocoBase places the application switcher before the brand in the same container.
  const children = React.Children.toArray(logo.props.children);
  const brand = children.pop();
  return React.cloneElement(logo, {}, children, <WorkspaceLink>{brand}</WorkspaceLink>);
}

function renderMenuHeader(logo: React.ReactNode, _title: React.ReactNode, menu?: { mode?: string }) {
  // ProLayout also invokes this renderer for the sidebar, which has no logo in mixed layout.
  if (menu) return menu.mode === 'horizontal' ? linkBrand(logo) : null;

  // On mobile ProLayout already wraps the logo in a span and a placeholder anchor.
  if (!React.isValidElement<React.PropsWithChildren>(logo)) return logo;
  const anchor = logo.props.children;
  if (!React.isValidElement<React.PropsWithChildren>(anchor) || anchor.type !== 'a') return logo;
  return React.cloneElement(logo, {}, linkBrand(anchor.props.children));
}

export function WorkspaceAdminLayout(props: React.ComponentProps<typeof AdminLayout>) {
  return <AdminLayout {...props} menuHeaderRender={renderMenuHeader} />;
}
