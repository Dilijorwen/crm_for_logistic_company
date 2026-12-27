/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { createHash } from 'node:crypto';
import type { Context } from '@nocobase/actions';
import type { Model } from '@nocobase/database';
import type { Plugin } from '@nocobase/server';
import type { PersonalizableColumn, TableIdentity } from '../../shared/contracts';
import { fixedGroup, record, RESIZABLE_TABLE_MODELS, RESIZABLE_COLUMN_MODELS } from '../../shared/contracts';
import type { AuthorizedTable, TableConfigurationGateway } from '../application/ports';
import type { AuthorizedFilterTemplateTable } from '../application/FilterTemplatePorts';
import { PersonalizationError } from '../domain/PersonalizationError';
import { MAX_COLUMNS } from '../domain/ColumnPreferences';
import { filterPaths } from '../domain/FilterTemplate';

const PROCESS_DETAILS = new Set([
  'id',
  'run_number',
  'registration_number',
  'departure_city_name',
  'manager_name',
  'declarant_name',
  'manager_names',
  'declarant_names',
  'process_card_number',
]);
const PROCESS_DEFAULTS = [
  'status',
  'chinese_client_name',
  'invoice_number',
  'declaration_number',
  'application_number',
  'workspace-cargo',
];

interface SavedModel {
  uid: string;
  options: Record<string, unknown>;
}

const STATUS_LABEL_EXPRESSION =
  /^\{\{\s*t\(\s*(['"])([\w.-]+)\1(?:\s*,\s*\{\s*ns\s*:\s*(['"])([@\w./-]+)\3\s*\})?\s*\)\s*\}\}$/u;

function step(model: SavedModel, flow: string, key: string): Record<string, unknown> {
  return record(record(record(model.options.stepParams)[flow])[key]);
}

function hash(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function pathAllowed(params: Record<string, unknown>, path: string): boolean {
  if (
    Array.isArray(params.except) &&
    params.except.some((name) => typeof name === 'string' && (name === path || path.startsWith(`${name}.`)))
  )
    return false;
  if (!Array.isArray(params.fields) && !Array.isArray(params.appends)) return true;
  const allowed = [
    ...(Array.isArray(params.fields) ? params.fields : []),
    ...(Array.isArray(params.appends) ? params.appends : []),
  ];
  return allowed.some((name) => typeof name === 'string' && (name === path || path.startsWith(`${name}.`)));
}

export class NocoBaseTableConfiguration implements TableConfigurationGateway {
  private readonly roles: string[];

  constructor(
    private readonly plugin: Plugin,
    context: Context,
  ) {
    this.roles = Array.isArray(context.state.currentRoles)
      ? context.state.currentRoles.filter((role: unknown): role is string => typeof role === 'string')
      : [context.state.currentRole || 'anonymous'];
  }

  async authorize(identity: TableIdentity): Promise<AuthorizedFilterTemplateTable> {
    const table = await this.findModel(identity.tableUid);
    if (!RESIZABLE_TABLE_MODELS.some((use) => use === table.options.use)) throw new PersonalizationError('NOT_FOUND');
    const path = await this.resolveInstancePath(identity);
    const instanceRootUid = identity.referencePath[0] || table.uid;
    await this.authorizeRoute(instanceRootUid);
    const resource = await this.tableResource(table);
    const dataSourceKey = typeof resource.dataSourceKey === 'string' ? resource.dataSourceKey : 'main';
    const collectionName = resource.collectionName;
    if (typeof collectionName !== 'string') throw new PersonalizationError('NOT_FOUND');
    const dataSource = this.plugin.app.dataSourceManager.get(dataSourceKey);
    const collection = dataSource?.collectionManager.getCollection(collectionName);
    if (!dataSource || !collection) throw new PersonalizationError('NOT_FOUND');
    this.readPermission(dataSourceKey, collectionName);
    if (typeof resource.associationName === 'string') {
      const [sourceName, associationName] = resource.associationName.split('.');
      const sourceCollection = dataSource.collectionManager.getCollection(sourceName);
      const association = sourceCollection?.getField(associationName);
      if (association?.options.target !== collectionName) throw new PersonalizationError('FORBIDDEN');
      if (!this.canReadField(dataSourceKey, sourceName, associationName)) throw new PersonalizationError('FORBIDDEN');
    }
    const children: Model[] = await this.plugin.db.getRepository('flowModels').find({
      filter: {
        'options.parentId': table.uid,
        'options.subKey': table.options.use === 'PopupSubTableFieldModel' ? 'subTableColumns' : 'columns',
      },
      fields: ['uid', 'options'],
    });
    const columnPaths: Model[] = await this.plugin.db.getRepository('flowModelTreePath').find({
      filter: { ancestor: table.uid, depth: 1 },
      fields: ['descendant', 'sort'],
    });
    // FlowEngine moves update the adjacency order; options.sortIndex can retain the original position.
    const treeSortIndexes = new Map(
      columnPaths.map((path) => [String(path.get('descendant')), Number(path.get('sort')) || 0]),
    );
    const sortIndexes = new Map(
      children.map((child) => {
        const uid = String(child.get('uid'));
        return [uid, treeSortIndexes.get(uid) ?? (Number(record(child.get('options')).sortIndex) || 0)];
      }),
    );
    const columns: PersonalizableColumn[] = [];
    const existingColumnUids: string[] = [];
    const resizableColumnUids: string[] = [];
    const grouped =
      table.options.use === 'TableBlockModel' &&
      collectionName === 'logistics_work_items' &&
      typeof table.options.parentId === 'string' &&
      (await this.findModel(table.options.parentId)).options.use === 'LogisticsWorkspaceTableBlockModel';
    if (grouped) {
      // The process and vehicle cells are projected by the wrapper, outside the list of configurable fields.
      existingColumnUids.push('workspace-trip', 'workspace-vehicle');
      resizableColumnUids.push('workspace-trip', 'workspace-vehicle');
      existingColumnUids.push('workspace-cargo');
      if (
        this.canReadField(dataSourceKey, 'cargo_orders', 'shipment_id') ||
        this.canReadField(dataSourceKey, 'cargo_orders', 'shipment')
      ) {
        resizableColumnUids.push('workspace-cargo');
        columns.push({
          uid: 'workspace-cargo',
          title: 'Карго',
          fieldPath: 'workspace-cargo',
          fixed: 'normal',
          source: 'projection',
        });
      }
    }
    const structuralColumns: unknown[] = [];
    const configuredPaths = new Set<string>();
    for (const child of children) {
      const model: SavedModel = { uid: String(child.get('uid')), options: record(child.get('options')) };
      structuralColumns.push([model.uid, model.options, sortIndexes.get(model.uid)]);
      if (!RESIZABLE_COLUMN_MODELS.some((use) => use === model.options.use)) continue;
      existingColumnUids.push(model.uid);
      if (model.options.use !== 'TableColumnModel' && model.options.use !== 'SubTableColumnModel') {
        resizableColumnUids.push(model.uid);
        continue;
      }
      const binding = step(model, 'fieldSettings', 'init');
      if (typeof binding.collectionName !== 'string' || (binding.dataSourceKey || 'main') !== dataSourceKey) continue;
      const isCollectionTable = ['TableBlockModel', 'TableSelectModel'].includes(String(table.options.use));
      if (isCollectionTable && binding.collectionName !== collectionName) continue;
      if (typeof binding.fieldPath !== 'string') continue;
      configuredPaths.add(binding.fieldPath);
      if (grouped && PROCESS_DETAILS.has(binding.fieldPath)) continue;
      if (!this.canReadPath(dataSourceKey, binding.collectionName, binding.fieldPath, model)) continue;
      resizableColumnUids.push(model.uid);
      if (grouped && binding.fieldPath === 'shipment_number') continue;
      const field = dataSource.collectionManager
        .getCollection(binding.collectionName)
        ?.getField(binding.fieldPath.split('.')[0]);
      const configuredTitle = step(model, 'tableColumnSettings', 'title').title;
      const title = configuredTitle || record(field.options.uiSchema).title || field.options.name;
      columns.push({
        uid: model.uid,
        title: typeof title === 'string' ? title : binding.fieldPath,
        fieldPath: binding.fieldPath,
        fixed: fixedGroup(step(model, 'tableColumnSettings', 'fixed').fixed || record(model.options.props).fixed),
      });
    }
    columns.sort((left, right) => (sortIndexes.get(left.uid) || 0) - (sortIndexes.get(right.uid) || 0));
    const collectionFields: unknown[] = [];
    for (const field of ['TableBlockModel', 'TableSelectModel'].includes(String(table.options.use))
      ? collection.getFields()
      : []) {
      const name = field.options.name;
      if (typeof name !== 'string') continue;
      collectionFields.push([name, field.options]);
      if (configuredPaths.has(name)) continue;
      const uid = `lc_field_${hash([dataSourceKey, collectionName, name])}`;
      existingColumnUids.push(uid);
      // NocoBase adds identifiers for record binding even when they are absent from the role's visible fields.
      // Keep previously saved UIDs opaque, but do not offer raw IDs or foreign keys as additional UI columns.
      if ((name === 'id' && field.options.primaryKey) || field.options.isForeignKey) continue;
      if (grouped && (PROCESS_DETAILS.has(name) || name === 'shipment_number')) continue;
      if (!this.canReadPath(dataSourceKey, collectionName, name)) continue;
      resizableColumnUids.push(uid);
      const title = record(field.options.uiSchema).title || name;
      columns.push({
        uid,
        title: typeof title === 'string' ? title : name,
        fieldPath: name,
        fixed: 'normal',
        source: 'collection',
      });
    }
    if (existingColumnUids.length > MAX_COLUMNS) throw new PersonalizationError('INVALID_SETTINGS');
    collectionFields.sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right)));
    structuralColumns.sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right)));
    const defaults = grouped
      ? PROCESS_DEFAULTS.flatMap((name) => columns.filter((column) => column.fieldPath === name))
      : [];
    const other = columns.filter((column) => !defaults.includes(column));
    const statusField = collection.getField('status');
    const statusEnum = record(statusField?.options.uiSchema).enum;
    const statusOptions =
      Array.isArray(statusEnum) && this.canReadPath(dataSourceKey, collectionName, 'status')
        ? await this.statusOptions(statusEnum)
        : undefined;
    return {
      tableUid: table.uid,
      instanceRootUid,
      instanceKey: hash(path),
      schemaSignature: hash([path, resource, structuralColumns, collectionFields, columns]),
      ...(grouped
        ? {
            defaultSettings: {
              version: 1 as const,
              columnOrder: [...defaults, ...other].map((column) => column.uid),
              hiddenColumnUids: other.map((column) => column.uid),
            },
          }
        : {}),
      columns,
      existingColumnUids,
      resizableColumnUids,
      canUseFilter: (filter) =>
        filterPaths(filter).every((path) => this.canReadPath(dataSourceKey, collectionName, path)),
      ...(statusOptions?.length ? { statusOptions } : {}),
    };
  }

  private async statusOptions(options: unknown[]): Promise<NonNullable<AuthorizedTable['statusOptions']>> {
    const entries = options.flatMap((option) => {
      const { value, label } = record(option);
      if (typeof value !== 'string' && typeof value !== 'number') return [];
      if (typeof value === 'string' ? !value.trim() : !Number.isFinite(value)) return [];
      const text = typeof label === 'string' ? label.trim() : '';
      return [{ value, text, translation: STATUS_LABEL_EXPRESSION.exec(text) }];
    });
    const locale = 'ru-RU';
    if (entries.some(({ translation }) => translation)) await this.plugin.app.localeManager.loadResourcesByLang(locale);
    return entries.map(({ value, text, translation }) => {
      const defaultLabel = String(value);
      const localized = translation
        ? this.plugin.app.i18n.t(translation[2], { ns: translation[4], lng: locale, defaultValue: defaultLabel })
        : text || defaultLabel;
      return { value, label: typeof localized === 'string' ? localized : defaultLabel };
    });
  }

  private async tableResource(table: SavedModel): Promise<Record<string, unknown>> {
    if (['TableBlockModel', 'TableSelectModel'].includes(String(table.options.use)))
      return step(table, 'resourceSettings', 'init');
    let current = table;
    const visited = new Set<string>();
    while (!visited.has(current.uid) && visited.size < 20) {
      visited.add(current.uid);
      const binding = step(current, 'fieldSettings', 'init');
      if (typeof binding.collectionName === 'string' && typeof binding.fieldPath === 'string') {
        const dataSourceKey = typeof binding.dataSourceKey === 'string' ? binding.dataSourceKey : 'main';
        const dataSource = this.plugin.app.dataSourceManager.get(dataSourceKey);
        let collectionName = binding.collectionName;
        for (const name of binding.fieldPath.split('.')) {
          if (!this.canReadField(dataSourceKey, collectionName, name)) throw new PersonalizationError('FORBIDDEN');
          const target = dataSource?.collectionManager.getCollection(collectionName)?.getField(name)?.options.target;
          if (typeof target !== 'string') throw new PersonalizationError('NOT_FOUND');
          collectionName = target;
        }
        return { ...binding, dataSourceKey, collectionName };
      }
      if (typeof current.options.parentId !== 'string') break;
      current = await this.findModel(current.options.parentId);
    }
    throw new PersonalizationError('NOT_FOUND');
  }

  private readPermission(dataSourceKey: string, collectionName: string): Record<string, unknown> {
    const dataSource = this.plugin.app.dataSourceManager.get(dataSourceKey);
    const permission = dataSource?.acl.can({ roles: this.roles, resource: collectionName, action: 'list' });
    if (!permission) throw new PersonalizationError('FORBIDDEN');
    return record(permission.params);
  }

  private canReadField(dataSourceKey: string, collectionName: string, name: string): boolean {
    const field = this.plugin.app.dataSourceManager
      .get(dataSourceKey)
      ?.collectionManager.getCollection(collectionName)
      ?.getField(name);
    // NocoBase omits hidden collection fields from JSON even when the role allows reading them.
    if (!field || field.options.hidden) return false;
    try {
      const params = this.readPermission(dataSourceKey, collectionName);
      if (collectionName === 'logistics_work_items' && name === 'status') {
        // The workspace projects shipment status and checks permissions on both fields.
        return [params, this.readPermission(dataSourceKey, 'shipments')].every(
          (permission) =>
            pathAllowed(permission, name) &&
            (!Array.isArray(permission.whitelist) || permission.whitelist.includes(name)) &&
            (!Array.isArray(permission.blacklist) || !permission.blacklist.includes(name)),
        );
      }
      const fields = params.fields;
      const appends = params.appends;
      const except = params.except;
      if (Array.isArray(except) && except.includes(name)) return false;
      if (!Array.isArray(fields) && !Array.isArray(appends)) return true;
      return [...(Array.isArray(fields) ? fields : []), ...(Array.isArray(appends) ? appends : [])].some(
        (field) => typeof field === 'string' && field.split('.')[0] === name,
      );
    } catch (error) {
      if (error instanceof PersonalizationError && error.code === 'FORBIDDEN') return false;
      throw error;
    }
  }

  private canReadPath(dataSourceKey: string, collectionName: string, path: string, model?: SavedModel): boolean {
    const dataSource = this.plugin.app.dataSourceManager.get(dataSourceKey);
    let currentCollection = collectionName;
    const names = path.split('.');
    for (let index = 0; index < names.length; index++) {
      const field = dataSource?.collectionManager.getCollection(currentCollection)?.getField(names[index]);
      if (!field || !this.canReadField(dataSourceKey, currentCollection, names[index])) return false;
      const target = field.options.target;
      const remainingPath = names.slice(index).join('.');
      const permission = this.readPermission(dataSourceKey, currentCollection);
      if (index === names.length - 1 && typeof target === 'string') {
        const targetCollection = dataSource?.collectionManager.getCollection(target);
        const label =
          (model && step(model, 'tableColumnSettings', 'fieldNames').label) ||
          targetCollection?.options.titleField ||
          'id';
        return (
          typeof label === 'string' &&
          pathAllowed(permission, `${remainingPath}.${label}`) &&
          this.canReadField(dataSourceKey, target, label)
        );
      }
      if (!pathAllowed(permission, remainingPath)) return false;
      if (index < names.length - 1) {
        if (typeof target !== 'string') return false;
        currentCollection = target;
      }
    }
    return true;
  }

  private async findModel(uid: string): Promise<SavedModel> {
    const model = await this.plugin.db
      .getRepository('flowModels')
      .findOne({ filterByTk: uid, fields: ['uid', 'options'] });
    if (!model) throw new PersonalizationError('NOT_FOUND');
    return { uid: String(model.get('uid')), options: record(model.get('options')) };
  }

  private async ancestors(uid: string): Promise<string[]> {
    const paths: Model[] = await this.plugin.db
      .getRepository('flowModelTreePath')
      .find({ filter: { descendant: uid }, fields: ['ancestor'] });
    return [uid, ...paths.map((path) => String(path.get('ancestor')))];
  }

  private async resolveInstancePath(identity: TableIdentity): Promise<string[]> {
    const canonical: string[] = [];
    for (let index = 0; index < identity.referencePath.length; index++) {
      let current = await this.findModel(identity.referencePath[index]);
      const destination = identity.referencePath[index + 1] || identity.tableUid;
      const visited = new Set<string>();
      while (current.options.use === 'ReferenceBlockModel') {
        if (visited.has(current.uid) || visited.size >= 20) throw new PersonalizationError('FORBIDDEN');
        visited.add(current.uid);
        canonical.push(current.uid);
        const targetUid = step(current, 'referenceSettings', 'target').targetUid;
        if (typeof targetUid !== 'string') throw new PersonalizationError('NOT_FOUND');
        current = await this.findModel(targetUid);
      }
      if (!visited.size || !(await this.ancestors(destination)).includes(current.uid)) {
        throw new PersonalizationError('FORBIDDEN');
      }
      canonical.push(current.uid);
    }
    if (canonical[canonical.length - 1] !== identity.tableUid) canonical.push(identity.tableUid);
    return canonical;
  }

  private async authorizeRoute(uid: string): Promise<void> {
    const ancestors = await this.ancestors(uid);
    const routes: Model[] = await this.plugin.db.getRepository('desktopRoutes').find({
      filter: { 'schemaUid.$in': ancestors },
      fields: ['id', 'parentId'],
    });
    if (!routes.length) throw new PersonalizationError('FORBIDDEN');
    if (this.roles.includes('root')) return;
    const roles = await this.plugin.db
      .getRepository('roles')
      .find({ filterByTk: this.roles, appends: ['desktopRoutes'] });
    const accessible = new Set<string>();
    for (const role of roles) {
      const roleRoutes: unknown = role.get('desktopRoutes');
      if (Array.isArray(roleRoutes)) {
        for (const route of roleRoutes) accessible.add(String(record(record(route).dataValues).id || record(route).id));
      }
    }
    if (!routes.some((route) => accessible.has(String(route.get('id'))))) throw new PersonalizationError('FORBIDDEN');
  }
}
