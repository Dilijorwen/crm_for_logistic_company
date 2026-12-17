/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { AuthProvider } from '../AuthProvider';

const auth = vi.hoisted(() => ({ setToken: vi.fn(), setAuthenticator: vi.fn() }));
vi.mock('@nocobase/client', () => ({ useApp: () => ({ apiClient: { auth } }) }));

it('installs the callback token and removes it from the URL before mounting the app', async () => {
  const onRender = vi.fn();
  function Page() {
    onRender(auth.setToken.mock.calls.length);
    return <span>{useLocation().search}</span>;
  }
  render(
    <MemoryRouter initialEntries={['/admin?token=callback&tab=1']}>
      <AuthProvider>
        <Page />
      </AuthProvider>
    </MemoryRouter>,
  );
  expect(await screen.findByText('?tab=1')).toBeTruthy();
  expect(auth.setToken).toHaveBeenCalledWith('callback');
  expect(onRender).toHaveBeenNthCalledWith(1, 1);
});
