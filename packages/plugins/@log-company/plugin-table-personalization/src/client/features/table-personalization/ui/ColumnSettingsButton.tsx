/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React, { useEffect } from 'react';
import { Button, Tooltip } from 'antd';
import { observer } from '@nocobase/flow-engine';
import { useACLContext, useCurrentUserContext } from '@nocobase/client';
import type { PersonalizedTableBlockModel } from '../model/PersonalizedTableBlockModel';

export const ColumnSettingsButton = observer(({ model }: { model: PersonalizedTableBlockModel }) => {
  const controller = model.personalization;
  const state = controller.state;
  const acl = useACLContext();
  const user = useCurrentUserContext();
  const owner = model.getPersonalizationOwner();
  const identitySignature = JSON.stringify(model.getPersonalizationIdentity());

  useEffect(() => {
    if (model.context.flowSettingsEnabled) {
      model.closePersonalizationSettings();
      return;
    }
    const identity = model.getPersonalizationIdentity();
    if (!controller.matches(identity, owner)) model.closePersonalizationSettings();
    controller.activate(identity, owner);
  }, [controller, model, owner, identitySignature, acl?.data, user?.data, model.context.flowSettingsEnabled]);

  if (model.context.flowSettingsEnabled) return null;
  return (
    <Tooltip title="Колонки">
      <Button
        aria-label="Колонки"
        aria-haspopup="dialog"
        size="small"
        type="text"
        icon={
          <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M1 2h3v20H1zM6 2h3v8H6zM6 12h3v10H6zM11 2h3v5h-3zM11 17h3v5h-3zM16 7h3v4h4v3h-4v4h-3v-4h-4v-3h4z" />
          </svg>
        }
        onClick={() => model.openPersonalizationSettings()}
        disabled={state.isSaving}
      />
    </Tooltip>
  );
});
