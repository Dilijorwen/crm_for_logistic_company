/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React from 'react';
import { BlockGridModel, TableBlockModel } from '@nocobase/client';
import { decoratePermitTable } from '../ui/PermitWorkspaceTable';
import { initializeWorkspaceSection } from './workspaceSection';

export class PermitDocumentsPageGridModel extends BlockGridModel {
  onInit(options: unknown): void {
    super.onInit(options);
    this.emitter.on('onSubModelAdded', this.initializeWorkspaceTable);
    this.context.defineMethod('decorateTableElement', (element: React.ReactElement, table: TableBlockModel) =>
      this.isWorkspaceTable(table) ? decoratePermitTable(element, table) : element,
    );
    this.context.defineMethod('isFilterOnlyTableTemplateHost', (table: TableBlockModel) =>
      this.isWorkspaceTable(table),
    );
  }

  async onDispatchEventStart(eventName: string): Promise<void> {
    await super.onDispatchEventStart(eventName);
    // Apply the default section before the native child table fetches its first page.
    if (eventName === 'beforeRender') this.mapSubModels('items', this.initializeWorkspaceTable);
  }

  private readonly initializeWorkspaceTable = (item: unknown): void => {
    if (
      item instanceof TableBlockModel &&
      item.collection?.name === 'permit_documents' &&
      this.isWorkspaceTable(item)
    ) {
      initializeWorkspaceSection(item);
    }
  };

  private isWorkspaceTable(table: TableBlockModel): boolean {
    const name = table.collection?.name;
    return (
      (name === 'permit_documents' || name === 'technical_regulations') &&
      this.mapSubModels('items', (item) => item.uid).includes(table.uid)
    );
  }
}

PermitDocumentsPageGridModel.define({ label: 'Разрешительные документы и технические регламенты' });
