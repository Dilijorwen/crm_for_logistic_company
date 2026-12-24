/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { defineCollection, type FieldOptions } from '@nocobase/database';
import { CARGO_STATUS_LABELS } from '../../contracts/cargo';

function decimal(name: string, title: string, scale = 2): FieldOptions {
  return {
    name,
    title,
    type: 'decimal',
    precision: 12 + scale,
    scale,
    interface: 'number',
    uiSchema: { title, type: 'number', 'x-component': 'InputNumber', 'x-component-props': { stringMode: true } },
  };
}

function association(name: string, title: string, target: string, label: string, required: boolean): FieldOptions {
  return {
    name,
    title,
    type: 'belongsTo',
    interface: 'm2o',
    target,
    targetKey: 'id',
    foreignKey: name + '_id',
    allowNull: !required,
    onDelete: required ? 'RESTRICT' : 'SET NULL',
    uiSchema: {
      title,
      type: 'object',
      required,
      'x-component': 'AssociationField',
      'x-component-props': { fieldNames: { value: 'id', label } },
    },
  };
}

export default defineCollection({
  name: 'cargo_orders',
  title: 'Заказы карго',
  template: 'general',
  uiManageable: true,
  autoGenId: false,
  titleField: 'id',
  filterTargetKey: 'id',
  createdAt: true,
  updatedAt: true,
  createdBy: true,
  updatedBy: true,
  migrationRules: ['overwrite', 'schema-only'],
  indexes: [{ fields: ['client_id'] }, { fields: ['shipment_id'] }],
  fields: [
    {
      name: 'createdAt',
      field: 'createdAt',
      type: 'date',
      interface: 'createdAt',
      uiSchema: {
        title: 'Дата заказа',
        type: 'datetime',
        'x-component': 'DatePicker',
        'x-component-props': { dateFormat: 'DD.MM.YYYY', showTime: false },
        'x-read-pretty': true,
      },
    },
    {
      type: 'bigInt',
      name: 'id',
      interface: 'id',
      primaryKey: true,
      autoIncrement: true,
      allowNull: false,
      uiSchema: { title: 'Номер заказа', type: 'number', 'x-component': 'InputNumber', 'x-read-pretty': true },
    },
    { type: 'bigInt', name: 'client_id', interface: 'integer', isForeignKey: true, allowNull: false },
    { type: 'bigInt', name: 'shipment_id', interface: 'integer', isForeignKey: true, allowNull: true },
    association('client', 'Клиент', 'russian_clients', 'name', true),
    association('shipment', 'Поставка', 'shipments', 'shipment_number', false),
    {
      type: 'string',
      name: 'status',
      interface: 'select',
      defaultValue: 'calculation',
      allowNull: false,
      uiSchema: {
        title: 'Статус заказа',
        type: 'string',
        'x-component': 'Select',
        enum: Object.entries(CARGO_STATUS_LABELS).map(([value, label]) => ({ value, label })),
      },
    },
    {
      type: 'json',
      name: 'goods',
      interface: 'json',
      allowNull: false,
      uiSchema: { title: 'Товары для расчёта', 'x-component': 'Input.JSON' },
    },
    {
      type: 'json',
      name: 'payments',
      interface: 'json',
      allowNull: false,
      defaultValue: [],
      uiSchema: { title: 'Поступления от клиента', 'x-component': 'Input.JSON' },
    },
    decimal('billed_rub', 'Выставлено клиенту, ₽'),
    decimal('billed_usd', 'Выставлено клиенту, $'),
    {
      type: 'string',
      name: 'upd_number',
      interface: 'input',
      uiSchema: { title: 'Номер УПД', 'x-component': 'Input' },
    },
    {
      type: 'dateOnly',
      name: 'upd_date',
      interface: 'date',
      uiSchema: {
        title: 'Дата УПД',
        'x-component': 'DatePicker',
        'x-component-props': { dateOnly: true, picker: 'date' },
      },
    },
    decimal('china_payment', 'Оплата в КНР (без %)'),
    {
      type: 'string',
      name: 'china_currency',
      interface: 'select',
      uiSchema: {
        title: 'Валюта оплаты в КНР',
        'x-component': 'Select',
        enum: ['USD', 'CNY'].map((value) => ({ value, label: value })),
      },
    },
    decimal('china_purchase_rate', 'Курс покупки валюты', 8),
    decimal('russia_costs', 'Расходы в России'),
  ],
});
