/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { APIClientContext } from '../../api-client';
import { Application } from '../../application/Application';
import { ApplicationContext } from '../../application/context';
import { CurrentUserProvider, useCurrentUserContext } from '../CurrentUserProvider';

describe('CurrentUserProvider', () => {
  afterEach(() => {
    localStorage.clear();
  });

  function mountUser(token: string) {
    const app = new Application();
    const api = app.apiClient;
    api.auth.token = token;
    const request = vi.spyOn(api, 'request').mockResolvedValue({ data: { data: { id: 7 } } });
    const view = renderHook(useCurrentUserContext, {
      wrapper: ({ children }) => (
        <MemoryRouter>
          <ApplicationContext.Provider value={app}>
            <APIClientContext.Provider value={api}>
              <CurrentUserProvider>{children}</CurrentUserProvider>
            </APIClientContext.Provider>
          </ApplicationContext.Provider>
        </MemoryRouter>
      ),
    });
    return { ...view, api, request };
  }

  it('skips the guest check and refreshes the current user after sign-in', async () => {
    const { result, api, request } = mountUser('');
    await waitFor(() => expect(result.current?.loading).toBe(false));
    expect(request).not.toHaveBeenCalled();
    api.auth.token = 'session';
    await act(async () => {
      await result.current.refreshAsync();
    });
    expect(request).toHaveBeenCalledTimes(1);
    expect(result.current.data.data.id).toBe(7);
  });

  it('validates a stored token when the app loads', async () => {
    const { result, request } = mountUser('stored');
    await waitFor(() => expect(result.current?.data?.data?.id).toBe(7));
    expect(request).toHaveBeenCalledWith(expect.objectContaining({ url: '/auth:check' }));
  });
});
