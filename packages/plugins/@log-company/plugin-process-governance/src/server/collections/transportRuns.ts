/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { defineCollection, type FieldOptions } from '@nocobase/database';
import { idField } from './logisticsCollectionFields';
import { TRANSPORT_TYPES, TRANSPORT_TYPE_LABELS } from '../../shared/transport';

function primaryEmployee(name: 'manager' | 'declarant', title: string): FieldOptions[] {
  const foreignKey = name + '_id';
  return [
    { type: 'bigInt', name: foreignKey, interface: 'integer', isForeignKey: true, allowNull: true },
    {
      type: 'belongsTo',
      name,
      interface: 'm2o',
      target: 'users',
      targetKey: 'id',
      foreignKey,
      onDelete: 'SET NULL',
      allowNull: true,
      uiSchema: {
        type: 'object',
        title,
        'x-component': 'AssociationField',
        'x-component-props': { multiple: false, fieldNames: { value: 'id', label: 'nickname' } },
      },
    },
  ];
}

export default defineCollection({
  name: 'transport_runs',
  title: 'Транспортные средства',
  hidden: false,
  template: 'general',
  view: false,
  autoGenId: false,
  createdAt: true,
  createdBy: true,
  updatedAt: true,
  updatedBy: true,
  logging: true,
  titleField: 'run_number',
  filterTargetKey: ['id'],
  migrationRules: ['overwrite', 'schema-only'],
  indexes: [
    { name: 'transport_runs_type_number_idx', fields: ['transport_type', 'run_number'] },
    { name: 'transport_runs_run_number_unique', unique: true, fields: ['run_number'] },
    { name: 'transport_runs_vehicle_id_idx', fields: ['vehicle_id'] },
    { name: 'transport_runs_manager_id_idx', fields: ['manager_id'] },
    { name: 'transport_runs_declarant_id_idx', fields: ['declarant_id'] },
    { name: 'transport_runs_departure_city_id_idx', fields: ['departure_city_id'] },
  ],
  fields: [
    idField,
    {
      type: 'string',
      name: 'transport_type',
      interface: 'select',
      allowNull: false,
      uiSchema: {
        type: 'string',
        title: 'Тип перевозки',
        'x-component': 'Select',
        required: true,
        enum: TRANSPORT_TYPES.map((value) => ({ value, label: TRANSPORT_TYPE_LABELS[value] })),
      },
    },
    {
      type: 'integer',
      name: 'run_number',
      interface: 'integer',
      allowNull: false,
      uiSchema: {
        type: 'number',
        title: 'Номер ТС в CRM',
        'x-component': 'InputNumber',
        'x-read-pretty': true,
      },
    },
    { type: 'bigInt', name: 'vehicle_id', interface: 'integer', isForeignKey: true, allowNull: false, hidden: true },
    {
      type: 'belongsTo',
      name: 'vehicle',
      interface: 'm2o',
      target: 'vehicles',
      targetKey: 'id',
      foreignKey: 'vehicle_id',
      onDelete: 'RESTRICT',
      allowNull: false,
      hidden: true,
      uiSchema: {
        type: 'object',
        title: 'Транспортное средство',
        'x-component': 'AssociationField',
        'x-component-props': {
          multiple: false,
          disabled: true,
          fieldNames: { value: 'id', label: 'registration_number' },
        },
        required: true,
      },
    },
    {
      type: 'virtual',
      name: 'registration_number_input',
      interface: 'input',
      uiSchema: {
        type: 'string',
        title: 'Номер ТС',
        'x-component': 'Input',
        required: true,
      },
    },
    ...primaryEmployee('manager', 'Менеджер'),
    ...primaryEmployee('declarant', 'Декларант'),
    { type: 'bigInt', name: 'departure_city_id', interface: 'integer', isForeignKey: true, allowNull: true },
    {
      type: 'belongsToMany',
      name: 'managers',
      interface: 'm2m',
      target: 'users',
      through: 'transport_run_managers',
      sourceKey: 'id',
      targetKey: 'id',
      foreignKey: 'transport_run_id',
      otherKey: 'user_id',
      onDelete: 'CASCADE',
      uiSchema: {
        type: 'array',
        title: 'Дополнительный менеджер',
        'x-component': 'AssociationField',
        'x-component-props': { multiple: true, fieldNames: { value: 'id', label: 'nickname' } },
      },
    },
    {
      type: 'belongsToMany',
      name: 'declarants',
      interface: 'm2m',
      target: 'users',
      through: 'transport_run_declarants',
      sourceKey: 'id',
      targetKey: 'id',
      foreignKey: 'transport_run_id',
      otherKey: 'user_id',
      onDelete: 'CASCADE',
      uiSchema: {
        type: 'array',
        title: 'Дополнительный декларант',
        'x-component': 'AssociationField',
        'x-component-props': { multiple: true, fieldNames: { value: 'id', label: 'nickname' } },
      },
    },
    {
      type: 'belongsToMany',
      name: 'shipments',
      interface: 'm2m',
      target: 'shipments',
      through: 'transport_run_shipments',
      sourceKey: 'id',
      targetKey: 'id',
      foreignKey: 'transport_run_id',
      otherKey: 'shipment_id',
      onDelete: 'CASCADE',
      uiSchema: {
        type: 'array',
        title: 'Карточки ДТ',
        'x-component': 'AssociationField',
        'x-component-props': { multiple: true, fieldNames: { value: 'id', label: 'shipment_number' } },
      },
    },
    {
      type: 'belongsToMany',
      name: 'parent_runs',
      interface: 'm2m',
      target: 'transport_runs',
      through: 'transport_run_parent_links',
      sourceKey: 'id',
      targetKey: 'id',
      foreignKey: 'child_run_id',
      otherKey: 'parent_run_id',
      onDelete: 'CASCADE',
      uiSchema: {
        type: 'array',
        title: 'Исходное ТС для реэкспорта',
        'x-component': 'AssociationField',
        'x-component-props': { multiple: true, fieldNames: { value: 'id', label: 'run_number' } },
      },
    },
    {
      type: 'belongsToMany',
      name: 'child_runs',
      interface: 'm2m',
      target: 'transport_runs',
      through: 'transport_run_parent_links',
      sourceKey: 'id',
      targetKey: 'id',
      foreignKey: 'parent_run_id',
      otherKey: 'child_run_id',
      onDelete: 'CASCADE',
      uiSchema: {
        type: 'array',
        title: 'ТС реэкспорта',
        'x-component': 'AssociationField',
        'x-component-props': { multiple: true, fieldNames: { value: 'id', label: 'run_number' } },
      },
    },
    {
      type: 'hasMany',
      name: 'history',
      interface: 'o2m',
      target: 'transport_run_history',
      sourceKey: 'id',
      foreignKey: 'transport_run_id',
      targetKey: 'id',
      onDelete: 'CASCADE',
      uiSchema: {
        type: 'array',
        title: 'История',
        'x-component': 'AssociationField',
        'x-component-props': { multiple: true },
      },
    },
  ],
});
