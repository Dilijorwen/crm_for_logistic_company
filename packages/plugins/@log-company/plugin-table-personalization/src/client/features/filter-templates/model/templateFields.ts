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
import { record } from '../../../../shared/contracts';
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

type PathCheck = (path: string, branch: boolean) => boolean;

function pathCheck(permission: unknown, parent?: PathCheck): PathCheck {
  const { fields, appends, except, whitelist } = record(permission);
  const allowed = [fields, appends].filter(Array.isArray);
  if (!allowed.length && Array.isArray(whitelist)) allowed.push(whitelist);
  const includes = (path: string, name: unknown) =>
    typeof name === 'string' && (path === name || path.startsWith(name + '.'));
  return (path, branch) => {
    if (parent && !parent(path, branch)) return false;
    if (Array.isArray(except) && except.some((name) => includes(path, name))) return false;
    return (
      !allowed.length ||
      allowed.some((names) =>
        names.some(
          (name) => includes(path, name) || (branch && typeof name === 'string' && name.startsWith(path + '.')),
        ),
      )
    );
  };
}

async function accessibleProperties(
  table: TableBlockModel,
  collection: Collection,
  meta: PropertyMeta,
  configured?: string[],
  parent?: PathCheck,
): Promise<Record<string, PropertyMeta>> {
  const properties = typeof meta.properties === 'function' ? await meta.properties() : meta.properties;
  if (!properties) return {};
  const action = {
    dataSourceKey: collection.dataSourceKey,
    resourceName: collection.name,
    actionName: table.getAclActionName(),
  };
  // Полевая проверка FlowEngine сравнивает только точные имена и пропускает except.
  const grant = table.context.acl.getResourceActionParams(action.resourceName, action.actionName, action.dataSourceKey);
  const permission = grant && (await table.context.aclCheck(action));
  if (grant && !permission) return {};
  const allowed = pathCheck(permission, parent);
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
      // NocoBase фильтрует ignoreFieldNames только на верхнем уровне. Проверяем связанную
      // коллекцию при раскрытии поля, не обходя заранее все связи и циклы.
      const target = field.targetCollection;
      if (field.options.target && !target) return;
      if (!allowed(field.name, Boolean(target))) return;
      if (!grant && !(await table.context.aclCheck({ ...action, fields: [field.name] }))) return;
      const visible =
        target && property.properties
          ? {
              ...property,
              properties: () =>
                accessibleProperties(table, target, property, undefined, (path, branch) =>
                  allowed(field.name + '.' + path, branch),
                ),
            }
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
