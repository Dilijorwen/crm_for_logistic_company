/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { FilterActionModel } from '@nocobase/client';
import type { TableBlockModel } from '@nocobase/client';
import { createCollectionContextMeta } from '@nocobase/flow-engine';
import type { Collection, FlowModel, PropertyMeta } from '@nocobase/flow-engine';
import type { SavedFilter } from '../../../../shared/filterTemplates';

export function configuredFilterFields(table: TableBlockModel): string[] | undefined {
  const action = table.findSubModel('actions', (candidate) => candidate instanceof FilterActionModel);
  return action instanceof FilterActionModel ? action.props.filterableFieldNames : undefined;
}

export function isTemplateFilterAllowed(table: TableBlockModel, filter: SavedFilter): boolean {
  const configured = configuredFilterFields(table);
  if (!configured) return true;
  const allowed = (group: SavedFilter): boolean =>
    group.items.every((item) => ('items' in item ? allowed(item) : configured.includes(item.path.split('.')[0])));
  return allowed(filter);
}

async function accessibleProperties(
  table: TableBlockModel,
  collection: Collection,
  meta: PropertyMeta,
  configured?: string[],
): Promise<Record<string, PropertyMeta>> {
  const properties = typeof meta.properties === 'function' ? await meta.properties() : meta.properties;
  if (!properties) return {};
  const entries = await Promise.all(
    collection.getFields().map(async (field) => {
      const property = properties[field.name];
      if (
        !property ||
        !field.interface ||
        !field.filterable ||
        field.options.hidden ||
        field.options.filterable === false
      )
        return;
      if (configured && !configured.includes(field.name)) return;
      const readable = await table.context.aclCheck({
        dataSourceKey: collection.dataSourceKey,
        resourceName: collection.name,
        actionName: table.getAclActionName(),
        fields: [field.name],
      });
      if (!readable) return;

      // NocoBase фильтрует ignoreFieldNames только на верхнем уровне. Проверяем связанную
      // коллекцию при раскрытии поля, не обходя заранее все связи и циклы.
      const target = field.targetCollection;
      if (field.options.target && !target) return;
      const visible =
        target && property.properties
          ? { ...property, properties: () => accessibleProperties(table, target, property) }
          : property;
      return [field.name, visible] as const;
    }),
  );
  return Object.fromEntries(entries.filter((entry): entry is NonNullable<typeof entry> => !!entry));
}

export async function createTemplateFilterModel(
  table: TableBlockModel,
  configured = configuredFilterFields(table),
): Promise<FlowModel | null> {
  const collection = table.collection;
  const source = table.context.getPropertyOptions('collection')?.meta ?? createCollectionContextMeta(collection);
  const meta = typeof source === 'function' ? await source() : source;
  if (!meta) return null;
  const properties = await accessibleProperties(table, collection, meta, configured);
  if (!Object.keys(properties).length) return null;
  const fork = table.createFork({}, undefined, { register: false });
  fork.context.defineProperty('collection', { value: collection, meta: { ...meta, properties } });
  return fork.context.model;
}
