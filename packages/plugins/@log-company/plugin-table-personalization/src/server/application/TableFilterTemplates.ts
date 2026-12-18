/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { record } from '../../shared/contracts';
import type { FilterTemplateList, FilterTemplateOperation } from '../../shared/filterTemplates';
import { effectiveSettings, parseIdentity, parseSettings } from '../domain/ColumnPreferences';
import { restoreColumnSettings } from '../domain/RestoreColumnSettings';
import {
  invalidTemplate,
  parseRevision,
  parseSavedFilter,
  parseTemplateId,
  parseTemplateName,
  parseTemplateSearchTerm,
} from '../domain/FilterTemplate';
import { FilterTemplateError } from '../domain/FilterTemplateError';
import { PersonalizationError } from '../domain/PersonalizationError';
import type { FilterTemplateConfiguration, FilterTemplateRepository } from './FilterTemplatePorts';
import { statusTemplateDrafts } from '../domain/StatusTemplateDrafts';

const INPUT_KEYS = {
  list: ['identity'],
  create: ['identity', 'name', 'filter', 'columnSettings', 'schemaSignature'],
  rename: ['identity', 'id', 'revision', 'name'],
  update: ['identity', 'id', 'revision', 'filter', 'columnSettings', 'schemaSignature'],
  delete: ['identity', 'id', 'revision'],
} as const;

export class TableFilterTemplates {
  constructor(
    private readonly configuration: FilterTemplateConfiguration,
    private readonly repository: FilterTemplateRepository,
    private readonly userId: string,
  ) {}

  async execute(operation: FilterTemplateOperation, input: unknown): Promise<FilterTemplateList> {
    const values = record(input);
    const keys: readonly string[] = INPUT_KEYS[operation];
    const savesSnapshot = operation === 'create' || operation === 'update';
    const allowedKeys = savesSnapshot ? [...keys, 'searchTerm'] : keys;
    if (keys.some((key) => !(key in values)) || Object.keys(values).some((key) => !allowedKeys.includes(key)))
      invalidTemplate();
    const searchTerm = parseTemplateSearchTerm(values.searchTerm);
    const identity = parseIdentity(values.identity);
    const name = operation === 'create' || operation === 'rename' ? parseTemplateName(values.name) : undefined;
    const filter = savesSnapshot ? parseSavedFilter(values.filter) : undefined;
    const submittedColumns = savesSnapshot ? parseSettings(values.columnSettings) : undefined;
    if (submittedColumns && (typeof values.schemaSignature !== 'string' || values.schemaSignature.length !== 64))
      invalidTemplate();
    const id = operation !== 'create' && operation !== 'list' ? parseTemplateId(values.id) : undefined;
    const revision = id ? parseRevision(values.revision) : undefined;
    const table = await this.configuration.authorize(identity);
    const resizable = table.resizableColumnUids || table.columns.map((column) => column.uid);
    if (operation === 'list' && table.statusOptions?.length) {
      const templates = statusTemplateDrafts(table.statusOptions, table.columns, table.defaultSettings);
      if (templates.length) {
        const { instanceKey, instanceRootUid, tableUid } = table;
        await this.repository.initialize({ userId: this.userId, instanceKey, instanceRootUid, tableUid }, templates);
      }
    }
    if (submittedColumns && values.schemaSignature !== table.schemaSignature)
      throw new PersonalizationError('SCHEMA_CHANGED');
    if (filter && !table.canUseFilter(filter)) throw new FilterTemplateError('FORBIDDEN');
    if (operation === 'create' && name && filter && submittedColumns) {
      await this.repository.create({
        userId: this.userId,
        instanceKey: table.instanceKey,
        instanceRootUid: table.instanceRootUid,
        tableUid: table.tableUid,
        name,
        filter,
        columnSettings: restoreColumnSettings(
          submittedColumns,
          null,
          table.columns,
          table.existingColumnUids,
          resizable,
        ),
        revision: 1,
        ...(searchTerm !== undefined ? { searchTerm } : {}),
      });
    } else if (id) {
      await this.repository.change(table.instanceKey, this.userId, id, (template) => {
        if (template.userId !== this.userId) throw new FilterTemplateError('FORBIDDEN');
        if (template.revision !== revision) throw new FilterTemplateError('CONFLICT');
        if (operation === 'delete') return null;
        return {
          ...template,
          ...(name ? { name } : {}),
          ...(filter ? { filter } : {}),
          ...(searchTerm !== undefined ? { searchTerm } : {}),
          ...(submittedColumns
            ? {
                columnSettings: restoreColumnSettings(
                  submittedColumns,
                  template.columnSettings,
                  table.columns,
                  table.existingColumnUids,
                  resizable,
                ),
              }
            : {}),
          revision: template.revision + 1,
        };
      });
    }
    const templates = [];
    for (const template of await this.repository.list(table.instanceKey, this.userId)) {
      if (!table.canUseFilter(template.filter)) continue;
      const columnSettings = effectiveSettings(template.columnSettings, table.columns, resizable);
      if (!columnSettings) throw new FilterTemplateError('INVALID_TEMPLATE');
      templates.push({
        id: template.id,
        name: template.name,
        filter: template.filter,
        columnSettings,
        revision: template.revision,
        ...(template.searchTerm !== undefined ? { searchTerm: template.searchTerm } : {}),
      });
    }
    return { templates, schemaSignature: table.schemaSignature };
  }
}
