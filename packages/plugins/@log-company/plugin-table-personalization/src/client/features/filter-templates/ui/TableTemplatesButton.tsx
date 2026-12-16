/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React from 'react';
import { BookOutlined, DownOutlined, FilterOutlined, UpOutlined } from '@ant-design/icons';
import { Badge, Button, Flex, Tooltip, Typography, theme } from 'antd';
import type { ButtonProps } from 'antd';
import { observer } from '@nocobase/flow-engine';
import type { SavedFilter } from '../../../../shared/filterTemplates';
import type { TableTemplateHost } from '../model/TableTemplateHost';
import type { SavedFilterActionModel } from '../model/SavedFilterActionModel';

function countConditions(filter: SavedFilter): number {
  return filter.items.reduce((count, item) => count + ('items' in item ? countConditions(item) : 1), 0);
}

export const TableTemplatesButton = observer(
  ({ model, action }: { model: TableTemplateHost; action?: SavedFilterActionModel }) => {
    const { token } = theme.useToken();
    const controller = model.templates;
    const state = controller.state;
    const identity = model.getPersonalizationIdentity();
    const owner = model.getPersonalizationOwner();
    const current = controller.matches(identity, owner);
    const expanded = state.isOpen && current;
    const selected = current && state.data?.templates.find((template) => template.id === state.selectedTemplateId);
    const count = countConditions(model.getAppliedFilter());
    const native: ButtonProps | undefined = action?.renderButton().props;
    const title = native?.children || 'Фильтр';
    const iconOnly = action?.props.iconOnly;
    const button = (
      <Button
        aria-label={typeof title === 'string' ? title : 'Фильтр'}
        aria-expanded={expanded}
        disabled={native?.disabled || state.isSaving || state.isApplying}
        icon={native?.icon ?? <FilterOutlined />}
        type={native?.type}
        size={native?.size}
        danger={native?.danger}
        loading={native?.loading}
        onClick={native?.onClick ?? (() => (expanded ? controller.close() : controller.activate(identity, owner)))}
        style={{
          ...((expanded || count) && !native?.danger && native?.type !== 'primary'
            ? { color: token.colorPrimaryText, background: token.colorPrimaryBg, borderColor: token.colorPrimaryBorder }
            : {}),
          ...native?.style,
        }}
      >
        {!iconOnly && title}
        {count > 0 && <Badge count={count} color={token.colorPrimary} size="small" />}
        {!iconOnly && (expanded ? <UpOutlined /> : <DownOutlined />)}
      </Button>
    );

    return (
      <Flex align="center" gap="small">
        {action?.props.tooltip ? <Tooltip title={action.props.tooltip}>{button}</Tooltip> : button}
        {selected && (
          <Typography.Text
            type="secondary"
            ellipsis={{ tooltip: selected.name }}
            style={{ maxWidth: 'min(28vw, 260px)' }}
          >
            <BookOutlined /> {selected.name}
          </Typography.Text>
        )}
      </Flex>
    );
  },
);
