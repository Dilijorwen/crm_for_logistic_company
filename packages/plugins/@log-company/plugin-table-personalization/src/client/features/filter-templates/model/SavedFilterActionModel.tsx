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
import type { CollectionBlockModel } from '@nocobase/client';
import type { MultiRecordResource } from '@nocobase/flow-engine';
import { emptyFilter } from '../../../../shared/filterTemplates';
import type { SavedFilter } from '../../../../shared/filterTemplates';
import { templateFilterKey } from '../../../shared/lib';
import type { TableTemplateHost } from './TableTemplateHost';
import { TableTemplatesButton } from '../ui/TableTemplatesButton';

export class SavedFilterActionModel extends FilterActionModel {
  declare props: FilterActionModel['props'] & { iconOnly?: boolean; tooltip?: React.ReactNode };
  appliedFilter: SavedFilter = emptyFilter();
  private notifying?: 'submit' | 'reset';

  getFlows() {
    const flows = super.getFlows();
    // The panel has already loaded the rows. Run the configured event flows once without
    // issuing another native query or replacing the committed filter with the default.
    if (this.notifying === 'submit') {
      flows.delete('submitSettings');
      flows.delete('replaceStandaloneTemplateFilter');
    } else if (this.notifying === 'reset') {
      flows.delete('resetSettings');
      flows.delete('resetAppliedTemplateFilter');
    }
    return flows;
  }

  async notifyAppliedFilter(event: 'submit' | 'reset') {
    this.notifying = event;
    try {
      await this.dispatchEvent(event);
    } finally {
      this.notifying = undefined;
    }
  }

  render() {
    const table = this.context.blockModel as TableTemplateHost | undefined;
    if (!this.context.flowSettingsEnabled && typeof table?.getTemplateFilterModel === 'function') {
      return <TableTemplatesButton model={table} action={this} />;
    }
    return super.render();
  }

  getTitle() {
    return this.props.iconOnly ? '' : super.getTitle();
  }
}

const filterMetadata = FilterActionModel.meta;
if (!filterMetadata) throw new Error('FilterActionModel metadata is not registered');
SavedFilterActionModel.define(filterMetadata);

SavedFilterActionModel.registerFlow({
  key: 'openTemplatePanel',
  on: 'click',
  sort: 1000,
  steps: {
    open: {
      handler(ctx) {
        const table = ctx.blockModel as TableTemplateHost | undefined;
        if (ctx.flowSettingsEnabled || typeof table?.getTemplateFilterModel !== 'function') return;
        ctx.model.setProps('open', false);
        const identity = table.getPersonalizationIdentity();
        const owner = table.getPersonalizationOwner();
        if (table.templates.state.isOpen && table.templates.matches(identity, owner)) table.templates.close();
        else return table.templates.activate(identity, owner);
      },
    },
  },
});

SavedFilterActionModel.registerFlow({
  key: 'filterTemplateDefaults',
  sort: 1000,
  steps: {
    initialize: {
      handler(ctx) {
        if (!['TableBlockModel', 'TableSelectModel'].includes(ctx.blockModel?.use || '') || ctx.flowSettingsEnabled)
          return;
        ctx.model.setProps('defaultFilterValue', emptyFilter());
        ctx.model.setProps('filterValue', emptyFilter());
      },
    },
  },
});

SavedFilterActionModel.registerFlow({
  key: 'replaceStandaloneTemplateFilter',
  on: 'submit',
  sort: -1,
  steps: {
    clear: {
      handler(ctx) {
        const block = ctx.blockModel as CollectionBlockModel | undefined;
        const resource = block?.resource as MultiRecordResource | undefined;
        if (!block || !resource) return;
        ctx.model.appliedFilter = JSON.parse(
          JSON.stringify(ctx.model.props.filterValue || emptyFilter()),
        ) as SavedFilter;
        const key = templateFilterKey(block.uid);
        resource.removeFilterGroup(key);
        block.setFilterActive(key, false);
      },
    },
  },
});

SavedFilterActionModel.registerFlow({
  key: 'resetAppliedTemplateFilter',
  on: 'reset',
  steps: {
    remember: {
      handler(ctx) {
        ctx.model.appliedFilter = JSON.parse(
          JSON.stringify(ctx.model.props.defaultFilterValue || emptyFilter()),
        ) as SavedFilter;
      },
    },
  },
});
