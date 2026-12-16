/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React from 'react';
import { FilterActionModel } from '@nocobase/client';
import type { TableBlockModel } from '@nocobase/client';
import { isEmptyFilter, transformFilter } from '@nocobase/utils/client';
import type { FilterGroupType } from '@nocobase/utils/client';
import { PersonalizedTableBlockModel } from '../../../features/table-personalization';
import {
  FilterTemplatesController,
  FilterTemplatesToolbar,
  isTemplateFilterAllowed,
  SavedFilterActionModel,
  TableFilterTemplateApi,
  TableTemplatesButton,
} from '../../../features/filter-templates';
import type { TableTemplateHost } from '../../../features/filter-templates';
import { record } from '../../../../shared/contracts';
import type { FilterTemplate, SavedFilter, TableTemplateSnapshot } from '../../../../shared/filterTemplates';
import { emptyFilter } from '../../../../shared/filterTemplates';
import { templateFilterKey } from '../../../shared/lib';
import { TableViewResource } from './TableViewResource';

function toNativeFilter(filter: SavedFilter): FilterGroupType {
  return {
    logic: filter.logic,
    items: filter.items.map((item) =>
      'items' in item ? toNativeFilter(item) : { ...item, value: item.value ?? (item.noValue ? true : null) },
    ),
  };
}

function templateStatus({ filter }: FilterTemplate): string | number | undefined {
  const [condition] = filter.items;
  if (
    filter.items.length !== 1 ||
    !('path' in condition) ||
    condition.path !== 'status' ||
    condition.operator !== '$eq'
  ) {
    return undefined;
  }
  const { value } = condition;
  return typeof value === 'string' || typeof value === 'number' ? value : undefined;
}

interface TemplateSearchAction {
  getTemplateSearch: () => string;
  prepareTemplateSearch: (value: string) => void;
}

export class TableTemplatesBlockModel extends PersonalizedTableBlockModel implements TableTemplateHost {
  private templateController?: FilterTemplatesController;
  private standaloneFilter: SavedFilter = emptyFilter();
  private preview?: ReturnType<TableViewResource['captureRows']>;
  private appliedColumns?: string;

  createPersonalizationResource(): TableViewResource {
    return this.context.createResource(TableViewResource);
  }

  hasActiveFilters(): boolean {
    return super.hasActiveFilters() || Boolean(this.resource?.getRequestParameter('searchTerm'));
  }

  get templates(): FilterTemplatesController {
    if (!this.templateController) {
      const api = new TableFilterTemplateApi(this.context.api);
      this.templateController = new FilterTemplatesController({
        request: async (operation, input) => {
          const result = await api.request(operation, input);
          return { ...result, templates: this.visibleTemplates(result.templates) };
        },
      });
    }
    return this.templateController;
  }

  isTemplateOperationBlocked(): boolean {
    return (
      this.personalization.state.isSaving ||
      this.personalization.state.isSavingWidth ||
      this.personalization.state.isLoading ||
      this.templates.state.isApplying
    );
  }

  private visibleTemplates(templates: FilterTemplate[]): FilterTemplate[] {
    const visible = templates.filter(({ filter }) => isTemplateFilterAllowed(this, filter));
    const options = this.collection?.getField('status')?.enum;
    if (!options?.length) return visible;

    const order = new Map<unknown, number>();
    options.forEach((option: unknown, index: number) => {
      const { value } = record(option);
      if (typeof value === 'string' || typeof value === 'number') order.set(value, index);
    });
    const expertise = order.get('expertise');
    if (expertise !== undefined && order.has('re_export')) {
      // Only the template list places re-export between expertise and the next status.
      order.set('re_export', expertise + 0.5);
    }
    const rank = (template: FilterTemplate) => order.get(templateStatus(template)) ?? options.length;
    return visible.sort((a, b) => rank(a) - rank(b));
  }

  getTemplateColor(template: FilterTemplate): string | undefined {
    const status = templateStatus(template);
    if (status === undefined) return undefined;
    const option = this.collection?.getField('status')?.enum?.find((item: unknown) => record(item).value === status);
    const { color } = record(option);
    return typeof color === 'string' ? color : undefined;
  }

  private filterAction(): FilterActionModel | undefined {
    return this.mapSubModels('actions', (action) => (action instanceof FilterActionModel ? action : undefined)).find(
      Boolean,
    );
  }

  private searchAction(): TemplateSearchAction | undefined {
    return this.mapSubModels('actions', (action) => {
      const search = action as Partial<TemplateSearchAction>;
      return typeof search.getTemplateSearch === 'function' && typeof search.prepareTemplateSearch === 'function'
        ? (search as TemplateSearchAction)
        : undefined;
    }).find(Boolean);
  }

  getTemplateFilterModel(): TableBlockModel {
    return this;
  }

  getAppliedFilter(): SavedFilter {
    const action = this.filterAction();
    const filter: SavedFilter =
      (action instanceof SavedFilterActionModel ? action.appliedFilter : action?.props.filterValue) ||
      this.standaloneFilter;
    return JSON.parse(JSON.stringify(filter)) as SavedFilter;
  }

  hasTemplateViewChanges(template: FilterTemplate): boolean {
    return (
      (this.searchAction()?.getTemplateSearch() ?? '') !== (template.searchTerm ?? '') ||
      this.appliedColumns !== JSON.stringify(this.personalization.state.data?.settings)
    );
  }

  async captureTemplateSnapshot(filter = this.getAppliedFilter()): Promise<TableTemplateSnapshot> {
    this.checkFilter(filter);
    const columnSettings = await this.captureColumnSettings();
    const searchTerm = this.searchAction()?.getTemplateSearch();
    return {
      columnSettings,
      filter: JSON.parse(JSON.stringify(filter)) as SavedFilter,
      ...(searchTerm !== undefined ? { searchTerm } : {}),
    };
  }

  private rowsBeforeEdit(resource: TableViewResource) {
    if (this.preview?.isCurrent()) return this.preview;
    const owner = this.getPersonalizationOwner();
    const identity = JSON.stringify(this.getPersonalizationIdentity());
    return resource.captureRows(
      () =>
        this.resource === resource &&
        this.getPersonalizationOwner() === owner &&
        JSON.stringify(this.getPersonalizationIdentity()) === identity,
    );
  }

  private revertFilter(resource: TableViewResource, rows: ReturnType<TableViewResource['captureRows']>) {
    if (!rows.isCurrent()) return;
    this.setTableFilter(resource, this.getAppliedFilter());
    rows.restore();
    this.preview = undefined;
  }

  async applyTableTemplate(template?: FilterTemplate): Promise<boolean> {
    const filter = template?.filter ?? emptyFilter();
    this.checkFilter(filter);
    this.closePersonalizationSettings();
    const identity = this.getPersonalizationIdentity();
    const owner = this.getPersonalizationOwner();
    if (!this.personalization.matches(identity, owner)) await this.personalization.activate(identity, owner);
    else if (!this.personalization.state.data) await this.personalization.reload();
    if (!this.personalization.matches(identity, owner)) return false;
    const resource = this.resource;
    if (!(resource instanceof TableViewResource)) throw new Error('Ресурс таблицы недоступен');
    const filterOnly = this.context.isFilterOnlyTableTemplateHost as
      | ((table: TableTemplatesBlockModel) => boolean)
      | undefined;
    const search = this.searchAction();
    const previousSearch = search?.getTemplateSearch();
    const previousRows = this.rowsBeforeEdit(resource);
    const isCurrent = () => this.personalization.matches(identity, owner) && previousRows.isCurrent();
    const loadRows = async () => {
      search?.prepareTemplateSearch(template?.searchTerm ?? '');
      await this.refreshFilter(filter, false);
    };
    try {
      if (filterOnly?.(this)) await loadRows();
      else {
        const restored = template
          ? await this.personalization.restore(template.columnSettings, loadRows)
          : await this.personalization.reset(loadRows);
        if (!isCurrent()) return false;
        if (!restored) throw new Error(this.personalization.state.error || 'Не удалось применить колонки шаблона');
      }
    } catch (error) {
      if (isCurrent()) {
        search?.prepareTemplateSearch(previousSearch ?? '');
        this.revertFilter(resource, previousRows);
      }
      throw error;
    }
    if (!isCurrent()) return false;
    return this.commitFilter(filter, template ? 'submit' : 'reset');
  }

  private checkFilter(filter: SavedFilter): void {
    if (!isTemplateFilterAllowed(this, filter)) throw new Error('Поле недоступно для фильтрации');
  }

  private setTableFilter(resource: TableViewResource, filter: SavedFilter): void {
    const action = this.filterAction();
    const standaloneKey = templateFilterKey(this.uid);
    if (action) {
      resource.removeFilterGroup(standaloneKey);
      this.setFilterActive(standaloneKey, false);
    }
    const key = action?.uid ?? standaloneKey;
    const transformed = transformFilter(toNativeFilter(filter));
    const hasFilter = !isEmptyFilter(transformed);
    if (hasFilter) resource.addFilterGroup(key, transformed);
    else resource.removeFilterGroup(key);
    this.setFilterActive(key, hasFilter);
  }

  private async refreshFilter(filter: SavedFilter, preview: boolean, page = 1): Promise<void> {
    const resource = this.resource;
    if (!(resource instanceof TableViewResource)) throw new Error('Ресурс таблицы недоступен');
    this.setTableFilter(resource, filter);
    resource.setSelectedRows([]);
    resource.setPage(page);
    if (this.getDataLoadingMode() === 'manual' && !this.hasActiveFilters()) {
      resource.clearRows();
    } else if (preview) await resource.refreshSearch();
    else await resource.refresh();
  }

  async previewTemplateFilter(filter?: SavedFilter): Promise<void> {
    const resource = this.resource;
    if (!(resource instanceof TableViewResource)) return;
    if (!filter && !this.preview) return;
    if (filter) this.checkFilter(filter);
    const previousRows = this.rowsBeforeEdit(resource);
    this.preview = filter ? previousRows : undefined;
    try {
      await this.refreshFilter(filter ?? this.getAppliedFilter(), true, filter ? 1 : previousRows.page);
    } catch (error) {
      this.revertFilter(resource, previousRows);
      throw error;
    }
  }

  async applyTemplateFilter(filter: SavedFilter): Promise<boolean> {
    this.checkFilter(filter);
    const resource = this.resource;
    if (!(resource instanceof TableViewResource)) throw new Error('Ресурс таблицы недоступен');
    const previousRows = this.rowsBeforeEdit(resource);
    try {
      await this.refreshFilter(filter, false);
    } catch (error) {
      this.revertFilter(resource, previousRows);
      throw error;
    }
    if (!previousRows.isCurrent()) return false;
    return this.commitFilter(filter, 'submit');
  }

  private async commitFilter(filter: SavedFilter, event: 'submit' | 'reset'): Promise<boolean> {
    this.preview = undefined;
    const saved = JSON.parse(JSON.stringify(filter)) as SavedFilter;
    const action = this.filterAction();
    action?.setProps({ filterValue: toNativeFilter(saved), open: false });
    if (action instanceof SavedFilterActionModel) action.appliedFilter = saved;
    this.standaloneFilter = action ? emptyFilter() : saved;
    // The server can adjust a saved layout to match the currently available columns.
    this.appliedColumns = JSON.stringify(this.personalization.state.data?.settings);
    if (action instanceof SavedFilterActionModel) await action.notifyAppliedFilter(event);
    return true;
  }

  onUnmount(): void {
    this.preview = undefined;
    this.templateController?.stop();
    super.onUnmount();
  }

  renderPersonalizationActions(): React.ReactNode {
    return this.filterAction() ? null : <TableTemplatesButton key="table-filter" model={this} />;
  }

  renderPersonalizationPanel(): React.ReactNode {
    return <FilterTemplatesToolbar key="filter-panel" model={this} />;
  }
}

const metadata = PersonalizedTableBlockModel.meta;
if (!metadata) throw new Error('TableBlockModel metadata is not registered');
TableTemplatesBlockModel.define(metadata);
