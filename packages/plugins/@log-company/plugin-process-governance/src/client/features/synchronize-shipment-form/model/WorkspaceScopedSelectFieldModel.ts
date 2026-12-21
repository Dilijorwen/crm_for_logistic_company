/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { css, RecordSelectFieldModel } from '@nocobase/client';
import { ConfigProvider, type FormInstance, theme } from 'antd';
import React from 'react';
import { useEmployeeOptions } from '../../../shared/lib';

// NocoBase 2.0.60 hardcodes the background of the overflow tooltip and its tags inline.
export function AssociationTooltipTheme({ children }: { children?: React.ReactNode }) {
  const { token } = theme.useToken();
  const root = css`
    --antd-arrow-background-color: ${token.colorBgElevated} !important;
    .ant-tooltip-inner {
      background: ${token.colorBgElevated} !important;
      color: ${token.colorText} !important;
    }
    .ant-tag {
      background: ${token.colorFillQuaternary} !important;
      border-color: ${token.colorBorder} !important;
      color: ${token.colorText};
    }
  `;
  return React.createElement(ConfigProvider, { tooltip: { classNames: { root } } }, children);
}

const oppositeFields: Record<string, string> = {
  manager: 'managers',
  managers: 'manager',
  declarant: 'declarants',
  declarants: 'declarant',
};

function EmployeeSelect({
  form,
  opposite,
  select,
}: {
  form: FormInstance;
  opposite: string;
  select: React.ReactElement<{ options?: unknown[] }>;
}) {
  const options = useEmployeeOptions(form, opposite, select.props.options ?? []);
  return React.cloneElement(select, { options });
}

export class LogisticsWorkspaceScopedSelectFieldModel extends RecordSelectFieldModel {
  render() {
    const field = this.context.collectionField;
    const opposite = field?.collection?.name === 'transport_runs' && oppositeFields[field.name];
    const select = super.render();
    const content =
      opposite && this.context.form
        ? React.createElement(EmployeeSelect, { key: opposite, form: this.context.form, opposite, select })
        : select;
    return React.createElement(AssociationTooltipTheme, null, content);
  }

  getDataSource(): unknown[] | undefined {
    const options: unknown[] | undefined = super.getDataSource();
    // NocoBase 2.0.60 reads the first record when both the count and cached option length are zero.
    return options?.length ? options : undefined;
  }
}
