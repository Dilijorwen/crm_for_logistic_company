/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { defineCollection, type FieldOptions } from '@nocobase/database';
import { Migration } from '@nocobase/server';
import { idField } from '../collections/logisticsCollectionFields';

function referenceCollection(name: string, title: string, extraFields: FieldOptions[] = []) {
  return defineCollection({
    name,
    title,
    template: 'general',
    autoGenId: false,
    titleField: 'name',
    filterTargetKey: 'id',
    fields: [
      idField,
      {
        type: 'string',
        name: 'name',
        interface: 'input',
        allowNull: false,
        uiSchema: { type: 'string', title: 'Название', 'x-component': 'Input', required: true },
      },
      {
        type: 'boolean',
        name: 'is_active',
        interface: 'checkbox',
        defaultValue: true,
        uiSchema: { type: 'boolean', title: 'Активен', 'x-component': 'Checkbox' },
      },
      ...extraFields,
    ],
  });
}

const references = [
  referenceCollection('departure_cities', 'Города отправления'),
  referenceCollection('chinese_clients', 'Китайские клиенты'),
  referenceCollection('our_companies', 'Наши компании'),
  referenceCollection('customs_warehouses', 'СВХ'),
  defineCollection({
    name: 'importer_contracts',
    autoGenId: false,
    hidden: true,
    isThrough: true,
    fields: [
      { type: 'bigInt', name: 'contract_id', isForeignKey: true },
      { type: 'bigInt', name: 'importer_id', isForeignKey: true },
    ],
  }),
  referenceCollection('contracts', 'Контракт', [
    {
      type: 'belongsToMany',
      name: 'importers',
      interface: 'm2m',
      target: 'our_companies',
      through: 'importer_contracts',
      sourceKey: 'id',
      targetKey: 'id',
      foreignKey: 'contract_id',
      otherKey: 'importer_id',
      onDelete: 'CASCADE',
      uiSchema: {
        type: 'array',
        title: 'Импортёры',
        'x-component': 'AssociationField',
        'x-component-props': { multiple: true, fieldNames: { value: 'id', label: 'name' } },
      },
    },
  ]),
];

export default class extends Migration {
  on = 'afterSync';

  async up() {
    const collections = this.db.getRepository('collections');
    await this.db.sequelize.transaction(async (transaction) => {
      for (const values of references) {
        const existing = await collections.findOne({ filter: { name: values.name }, transaction });
        if (!existing) await collections.create({ values, context: {}, transaction });
      }
    });
  }
}
