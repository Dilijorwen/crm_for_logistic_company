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
import { isEmptyFilter, transformFilter } from '@nocobase/utils/client';
import type { FilterGroupType } from '@nocobase/utils/client';
import { PersonalizedTableBlockModel } from '../../../features/table-personalization';
import {
  FilterTemplatesController,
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

interface TemplateSearchAction {
  getTemplateSearch: () => string;
  prepareTemplateSearch: (value: string) => void;
}

export class TableTemplatesBlockModel extends PersonalizedTableBlockModel implements TableTemplateHost {
  private templateController?: FilterTemplatesController;
  private standaloneFilter: SavedFilter = emptyFilter();

  createPersonalizationResource(): TableViewResource {
    return this.context.createResource(TableViewResource);
  }

  hasActiveFilters(): boolean {
    return super.hasActiveFilters() || Boolean(this.resource?.getRequestParameter('searchTerm'));
  }

  get templates(): FilterTemplatesController {
    if (!this.templateController)
      this.templateController = new FilterTemplatesController(new TableFilterTemplateApi(this.context.api));
    return this.templateController;
  }

  isTemplateOperationBlocked(): boolean {
    return (
      this.personalization.state.isSaving || this.personalization.state.isLoading || this.templates.state.isApplying
    );
  }

  getTemplateColor(template: FilterTemplate): string | undefined {
    const [condition] = template.filter.items;
    if (
      template.filter.items.length !== 1 ||
      !('path' in condition) ||
      condition.path !== 'status' ||
      condition.operator !== '$eq'
    ) {
      return undefined;
    }
    const option = this.collection
      ?.getField('status')
      ?.enum.find((item: unknown) => record(item).value === condition.value);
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

  async captureTemplateSnapshot(): Promise<TableTemplateSnapshot> {
    const columnSettings = await this.captureColumnSettings();
    const action = this.filterAction();
    const filter: SavedFilter =
      (action instanceof SavedFilterActionModel ? action.appliedFilter : action?.props.filterValue) ||
      this.standaloneFilter;
    const searchTerm = this.searchAction()?.getTemplateSearch();
    return {
      columnSettings,
      filter: JSON.parse(JSON.stringify(filter)) as SavedFilter,
      ...(searchTerm !== undefined ? { searchTerm } : {}),
    };
  }

  async applyTableTemplate(template?: FilterTemplate): Promise<boolean> {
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
    if (!filterOnly?.(this)) {
      const restored = template
        ? await this.personalization.restore(template.columnSettings)
        : await this.personalization.reset();
      if (!restored) throw new Error(this.personalization.state.error || 'Не удалось применить колонки шаблона');
      if (!this.personalization.matches(identity, owner)) return false;
    }
    const filter = JSON.parse(JSON.stringify(template?.filter || emptyFilter())) as SavedFilter;
    const nativeFilter = toNativeFilter(filter);
    this.searchAction()?.prepareTemplateSearch(template?.searchTerm ?? '');
    const action = this.filterAction();
    const standaloneKey = templateFilterKey(this.uid);
    if (action) {
      resource.removeFilterGroup(standaloneKey);
      this.setFilterActive(standaloneKey, false);
      action.setProps({ filterValue: nativeFilter, open: false });
      if (action instanceof SavedFilterActionModel) action.appliedFilter = filter;
    }
    this.standaloneFilter = action ? emptyFilter() : filter;
    const key = action?.uid ?? standaloneKey;
    const transformed = transformFilter(nativeFilter);
    const hasFilter = !isEmptyFilter(transformed);
    if (hasFilter) resource.addFilterGroup(key, transformed);
    else resource.removeFilterGroup(key);
    this.setFilterActive(key, hasFilter);
    resource.setSelectedRows([]);
    resource.setPage(1);
    if (this.getDataLoadingMode() === 'manual' && !this.hasActiveFilters()) {
      resource.clearRows();
    } else await resource.refresh();
    return true;
  }

  onUnmount(): void {
    this.templateController?.stop();
    super.onUnmount();
  }

  renderPersonalizationActions(): React.ReactNode {
    return [super.renderPersonalizationActions(), <TableTemplatesButton key="table-templates" model={this} />];
  }
}

const metadata = PersonalizedTableBlockModel.meta;
if (!metadata) throw new Error('TableBlockModel metadata is not registered');
TableTemplatesBlockModel.define(metadata);
