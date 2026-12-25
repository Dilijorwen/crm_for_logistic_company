/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { DefaultHeader, type HeaderProps } from '@ant-design/pro-layout';
import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { WorkspaceAdminLayout } from '../ui/WorkspaceAdminLayout';

const routes = vi.hoisted(() => vi.fn());
vi.mock('@nocobase/client', async (original) => ({
  ...(await original<typeof import('@nocobase/client')>()),
  useAllAccessDesktopRoutes: routes,
  AdminLayout: (props: HeaderProps) => (
    <DefaultHeader
      {...props}
      layout="mix"
      matchMenuKeys={[]}
      splitMenus
      logo={
        <div>
          <button>Приложения</button>
          <span>LOG Company</span>
        </div>
      }
    />
  ),
}));

describe('Ссылка в шапке', () => {
  it.each([false, true])('открывает реестр из другого раздела (мобильный режим %s)', (isMobile) => {
    routes.mockReturnValue({ allAccessRoutes: [{ children: [{ schemaUid: 'lclogworkspace' }] }] });
    render(
      <MemoryRouter basename="/crm" initialEntries={['/crm/admin/chats']}>
        <WorkspaceAdminLayout isMobile={isMobile} />
        <Routes>
          <Route path="/admin/chats" element={null} />
          <Route path="/admin/lclogworkspace" element={<p>Реестр процессов</p>} />
        </Routes>
      </MemoryRouter>,
    );
    const link = screen.getByRole('link', { name: 'LOG Company' });
    expect(link.getAttribute('href')).toBe('/crm/admin/lclogworkspace');
    expect(link.parentElement?.closest('a')).toBeNull();
    expect(screen.getByText('Приложения').closest('a')).toBeNull();
    fireEvent.click(link);
    expect(screen.getByText('Реестр процессов')).toBeTruthy();
  });

  it('использует главную страницу NocoBase, когда реестр недоступен', () => {
    routes.mockReturnValue({ allAccessRoutes: [{ schemaUid: 'orders' }] });
    render(
      <MemoryRouter>
        <WorkspaceAdminLayout />
      </MemoryRouter>,
    );
    expect(screen.getByRole('link', { name: 'LOG Company' }).getAttribute('href')).toBe('/admin');
  });
});
