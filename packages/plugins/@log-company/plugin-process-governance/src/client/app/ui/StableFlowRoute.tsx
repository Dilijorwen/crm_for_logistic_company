/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { FlowRoute, useCurrentRoute, useKeepAlive } from '@nocobase/client';
import { observer, useFlowEngine } from '@nocobase/flow-engine';
import { Skeleton } from 'antd';
import React, { useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { WORKSPACE_ROUTE_UID } from '../../../shared/workspace';

function WorkspaceFlowRoute() {
  const location = useLocation();
  const navigate = useNavigate();
  const initial = useRef<typeof location | null>(location);

  // FlowRoute rebuilds the history for a direct popup link from pathname alone.
  // Restore its comment once on the same popup, without adding a Back step.
  useEffect(() => {
    const link = initial.current;
    if (!link || link.key === location.key) return;
    initial.current = null;
    if (location.search || location.pathname !== link.pathname) return;
    const comment = new URLSearchParams(link.search).get('discussionComment');
    if (comment && /^[1-9]\d{0,18}$/.test(comment)) {
      navigate({ pathname: link.pathname, search: '?discussionComment=' + comment }, { replace: true });
    }
  }, [location, navigate]);

  return <FlowRoute />;
}

/** NocoBase 2.0.60 captures the global route UID on mount. A late inactive
 * KeepAlive child must first become its own active route before that happens. */
export const StableFlowRoute = observer(() => {
  const currentRoute = useCurrentRoute();
  const { active } = useKeepAlive();
  const engine = useFlowEngine();
  const initialized = useRef(false);
  if (active && currentRoute.schemaUid && currentRoute.schemaUid === engine.context.route.params?.name)
    initialized.current = true;

  // Once initialized, preserve the native route and its cached page on deactivation.
  if (initialized.current)
    return currentRoute.schemaUid === WORKSPACE_ROUTE_UID ? <WorkspaceFlowRoute /> : <FlowRoute />;
  return active ? <Skeleton active /> : null;
});
