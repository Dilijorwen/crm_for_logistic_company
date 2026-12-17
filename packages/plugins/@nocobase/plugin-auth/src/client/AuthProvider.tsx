/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { useApp } from '@nocobase/client';
import React, { useEffect } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';

export const AuthProvider: React.FC<React.PropsWithChildren> = (props) => {
  const app = useApp();
  const navigate = useNavigate();
  const location = useLocation();
  const token = new URLSearchParams(location.search).get('token');

  useEffect(() => {
    if (token) {
      const params = new URLSearchParams(location.search);
      const authenticator = params.get('authenticator');
      app.apiClient.auth.setToken(token);
      app.apiClient.auth.setAuthenticator(authenticator);

      params.delete('token');
      const newSearch = params.toString();
      navigate(
        {
          pathname: location.pathname,
          search: newSearch ? `?${newSearch}` : '',
        },
        { replace: true },
      );
    }
  }, [token, location.search, app, navigate, location.pathname]);

  return token ? null : <>{props.children}</>;
};
