/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React from 'react';
import { FieldModel } from '@nocobase/client';
import { Flex, Tag, Typography } from 'antd';

// Each value stays inside its own DetailsItemModel so NocoBase still checks field permissions.
export class ClientProfileValueModel extends FieldModel {
  render() {
    const value: unknown = this.props.value;
    const field = this.context.fieldPath;
    if (field === 'is_active') {
      if (value == null) return null;
      const active = value === true || value === 1;
      return (
        <Tag bordered={false} color={active ? 'success' : 'default'}>
          {active ? '● Активен' : 'Неактивен'}
        </Tag>
      );
    }
    const text = typeof value === 'string' && value.trim() ? value : '—';
    if (field === 'name') {
      return (
        <Typography.Title level={4} style={{ margin: 0, overflowWrap: 'anywhere' }}>
          {text}
        </Typography.Title>
      );
    }
    return (
      <Flex vertical gap={2}>
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          {field === 'contact_info' ? 'Контакт' : 'Комментарий'}
        </Typography.Text>
        <Typography.Text style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{text}</Typography.Text>
      </Flex>
    );
  }
}
ClientProfileValueModel.define({ label: 'Данные клиента' });
