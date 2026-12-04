/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { defineCollection } from '@nocobase/database';

export default defineCollection({
  name: 'russian_clients',
  title: 'Русские',
  template: 'general',
  uiManageable: true,
  autoGenId: false,
  titleField: 'name',
  filterTargetKey: 'id',
  createdAt: true,
  updatedAt: true,
  migrationRules: ['overwrite', 'schema-only'],
  fields: [
    { type: 'bigInt', name: 'id', interface: 'id', primaryKey: true, autoIncrement: true, allowNull: false },
    {
      type: 'string',
      name: 'name',
      interface: 'input',
      allowNull: false,
      unique: true,
      trim: true,
      validate: { notEmpty: true },
      uiSchema: { type: 'string', title: 'Название', required: true, 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'contact_info',
      interface: 'input',
      uiSchema: { type: 'string', title: 'Контакт', 'x-component': 'Input' },
    },
    {
      type: 'text',
      name: 'comment',
      interface: 'textarea',
      uiSchema: { type: 'string', title: 'Комментарий', 'x-component': 'Input.TextArea' },
    },
    {
      type: 'boolean',
      name: 'is_active',
      interface: 'checkbox',
      defaultValue: true,
      allowNull: false,
      uiSchema: { type: 'boolean', title: 'Активен', 'x-component': 'Checkbox' },
    },
    {
      type: 'hasMany',
      name: 'cargo_orders',
      interface: 'o2m',
      target: 'cargo_orders',
      sourceKey: 'id',
      targetKey: 'id',
      foreignKey: 'client_id',
      onDelete: 'RESTRICT',
      uiSchema: {
        type: 'array',
        title: 'Заказы карго',
        'x-component': 'AssociationField',
        'x-component-props': { multiple: true, fieldNames: { value: 'id', label: 'id' } },
      },
    },
  ],
});
