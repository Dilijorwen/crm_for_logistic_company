/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { FlowModelRenderer, useFlowViewContext, type FlowModel } from '@nocobase/flow-engine';
import { Alert, Button, Skeleton, Space } from 'antd';
import React, { useEffect, useMemo } from 'react';
import { WORKSPACE_CREATE_RUN_VIEW_UID, WORKSPACE_RUN_VIEW_UID } from '../../../../shared/workspace';
import { workspaceAnchors } from '../../../shared/lib';
import { ProcessEditor } from './ProcessVehicles';
import { WorkspaceEditorHeader } from '../../../shared/ui';
import { useWorkspaceViewModel } from '../model/useWorkspaceViewModel';

const retiredRunTabs = ['lcwsshiptab', 'lcwsruntreetab'];

/** Keep native page models, designer settings and openView's unsaved-form close handler. */
export function WorkspaceFlowPage({
  parentId,
  pageModelClass = 'ChildPageModel',
  onModelLoaded,
  ...rest
}: {
  parentId?: string;
  pageModelClass?: string;
  onModelLoaded?: (uid: string, model: FlowModel) => void;
}) {
  const ctx = useFlowViewContext();
  const navigation = ctx.view?.navigation;
  const tabUid = navigation?.viewParams?.tabUid;
  const runId = workspaceAnchors(ctx.view?.inputArgs).runId;
  const isRun = parentId === WORKSPACE_RUN_VIEW_UID;
  useEffect(() => {
    if (isRun && tabUid && retiredRunTabs.includes(tabUid)) {
      navigation?.changeTo({ tabUid: 'lcwsruntab' });
    }
  }, [navigation, isRun, tabUid]);
  const options = useMemo(
    () => ({ parentId, use: pageModelClass, async: true, subKey: 'page', subType: 'object' as const }),
    [parentId, pageModelClass],
  );
  const { model, error, retry } = useWorkspaceViewModel(options, (uid, page) => {
    const tabs = page.subModels?.tabs;
    if (isRun && Array.isArray(tabs)) {
      for (const tab of tabs) {
        if (retiredRunTabs.includes(tab.uid)) tab.setHidden(true);
      }
    }
    onModelLoaded?.(uid, page);
  });
  if (error)
    return (
      <Alert
        type="error"
        showIcon
        message="Не удалось загрузить карточку."
        action={
          <Space>
            <Button onClick={retry}>Повторить</Button>
            <Button onClick={() => ctx.view.close()}>Закрыть</Button>
          </Space>
        }
      />
    );
  const page = model ? (
    <FlowModelRenderer
      model={model}
      hideRemoveInSettings
      showFlowSettings={{ showBackground: false, showBorder: false }}
      showErrorFallback
      {...rest}
    />
  ) : (
    <Skeleton active />
  );
  // ChildPageModel renders its own back button in embedded views.
  const onBack = ctx.view.type === 'embed' ? undefined : () => ctx.view.close();
  if (isRun && runId && model)
    return (
      <ProcessEditor key={runId} host={model} runId={runId} onBack={onBack}>
        {page}
      </ProcessEditor>
    );
  return (
    <>
      {(isRun || parentId === WORKSPACE_CREATE_RUN_VIEW_UID) && (
        <WorkspaceEditorHeader
          label="Навигация по процессу"
          backLabel="К списку процессов"
          onBack={onBack}
          title={isRun ? <Skeleton.Input active /> : 'Новый процесс'}
        />
      )}
      {page}
    </>
  );
}
