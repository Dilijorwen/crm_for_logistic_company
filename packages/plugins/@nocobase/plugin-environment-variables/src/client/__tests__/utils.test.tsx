/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React from 'react';
import { renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { EnvAndSecretsContext } from '../EnvironmentVariablesAndSecretsProvider';
import { useGetEnvironmentVariablesCtx } from '../utils';

describe('useGetEnvironmentVariablesCtx', () => {
  it('does not require a variables request for guests', () => {
    const { result } = renderHook(useGetEnvironmentVariablesCtx);
    expect(result.current).toBeNull();
  });

  it('exposes values only after the request finishes', () => {
    const variablesRequest = { loading: true, data: { data: [{ name: 'region', value: 'east' }] } };
    const { result, rerender } = renderHook(useGetEnvironmentVariablesCtx, {
      wrapper: ({ children }) => (
        <EnvAndSecretsContext.Provider value={{ variablesRequest }}>{children}</EnvAndSecretsContext.Provider>
      ),
    });
    expect(result.current).toBeNull();
    variablesRequest.loading = false;
    rerender();
    expect(result.current).toEqual({ name: '$env', ctx: { region: 'east' } });
  });
});
