/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React from 'react';
import { Space } from 'antd';
import type { TableProps } from 'antd';
import { TableBlockModel, TableSelectModel } from '@nocobase/client';
import type { ResourceSettingsInitParams } from '@nocobase/client';
import type { FlowModel, FlowModelContext, MultiRecordResource } from '@nocobase/flow-engine';
import type { ColumnSettings, PersonalizableColumn, TableIdentity } from '../../../../shared/contracts';
import { MIN_COLUMN_WIDTH, MAX_COLUMN_WIDTH } from '../../../../shared/contracts';
import { TablePersonalizationApi } from '../api/TablePersonalizationApi';
import { normalizeDraft } from '../lib/columnLayout';
import { ColumnSettingsButton } from '../ui/ColumnSettingsButton';
import { ColumnWidthHeader } from '../ui/ColumnWidthHeader';
import { ColumnSettingsDialog } from '../ui/ColumnSettingsDialog';
import { PersonalizationController } from './PersonalizationController';
import { PersonalCollectionColumns } from './PersonalCollectionColumns';
import { createColumnDrag } from './columnDrag';
import { personalizationChoices, projectTableColumns } from './tableColumnProjection';
import { tableIdentity, tableOwner } from '../../../shared/lib';

declare class PersonalizedTableBase extends TableBlockModel {
  readonly personalization: PersonalizationController;
  getPersonalizationIdentity(): TableIdentity;
  getPersonalizationOwner(): string;
  openPersonalizationSettings(): Promise<void>;
  closePersonalizationSettings(): void;
  getPersonalizableColumns(): PersonalizableColumn[];
  getProjectedHeader(
    uid: string,
    label: string,
    defaultWidth: number,
    title: React.ReactNode,
  ): { title: React.ReactNode; width: number };
  captureColumnSettings(): Promise<ColumnSettings>;
  renderPersonalizationActions(): React.ReactNode;
  renderPersonalizationPanel(): React.ReactNode;
  createPersonalizationResource(context: FlowModelContext, params: ResourceSettingsInitParams): MultiRecordResource;
}

function withPersonalizedColumns(Base: typeof TableBlockModel): typeof PersonalizedTableBase {
  const isSelector = Base === TableSelectModel;
  return class extends Base {
    private personalController?: PersonalizationController;
    private personalizationView?: FlowModel['context']['view'];
    private readonly personalColumns = new PersonalCollectionColumns(this);
    private readonly withColumnDrag = createColumnDrag(this);

    private canPersonalizeColumns(): boolean {
      return !isSelector || this.props.personalizeColumns === true;
    }

    onInit(options: Parameters<TableBlockModel['onInit']>[0]): void {
      super.onInit(options);
      if (!this.canPersonalizeColumns()) return;
      const selection: NonNullable<TableProps['rowSelection']> = this.rowSelectionProps;
      const originalTitle = selection.columnTitle;
      if (selection.columnWidth == null) {
        // The native table copies rowSelectionProps after its tableSettings flows have run.
        Object.defineProperty(selection, 'columnWidth', {
          configurable: true,
          enumerable: true,
          get: () => {
            if (this.parent?.use === 'LogisticsWorkspaceTableBlockModel') return 34;
            const {
              dragSort = this.getStepParams('tableSettings', 'dragSort')?.dragSort,
              dragSortBy = this.getStepParams('tableSettings', 'dragSortBy')?.dragSortBy,
            } = this.props;
            return dragSort && dragSortBy ? 88 : 64;
          },
        });
      }
      selection.columnTitle = (checkbox) => {
        const selectionControl =
          typeof originalTitle === 'function'
            ? originalTitle(checkbox)
            : originalTitle ?? (!selection.hideSelectAll && checkbox);
        if (this.context.flowSettingsEnabled) return selectionControl;
        return (
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <ColumnSettingsButton model={this} />
            {selectionControl}
          </span>
        );
      };
    }

    createResource(context: FlowModelContext, params: ResourceSettingsInitParams): MultiRecordResource {
      const resource = this.createPersonalizationResource(context, params);
      const initialize = context.initializeTableResource as
        | ((current: MultiRecordResource, model: TableBlockModel) => void)
        | undefined;
      if (!isSelector && typeof initialize === 'function') initialize(resource, this);
      return resource;
    }

    createPersonalizationResource(context: FlowModelContext, params: ResourceSettingsInitParams): MultiRecordResource {
      return super.createResource(context, params);
    }

    get personalization(): PersonalizationController {
      if (!this.personalController) {
        this.personalController = new PersonalizationController(
          new TablePersonalizationApi(this.context.api),
          (data, isCurrent, commit) => this.personalColumns.synchronize(data, isCurrent, commit),
          () => this.personalColumns.clear(),
        );
      }
      return this.personalController;
    }

    getPersonalizationIdentity(): TableIdentity {
      return tableIdentity(this);
    }

    getPersonalizationOwner(): string {
      return tableOwner(this);
    }

    onMount(): void {
      super.onMount();
      if (this.canPersonalizeColumns())
        this.personalization.activate(this.getPersonalizationIdentity(), this.getPersonalizationOwner());
    }

    onUnmount(): void {
      this.closePersonalizationSettings();
      this.personalController?.stop();
      super.onUnmount();
    }

    async openPersonalizationSettings(): Promise<void> {
      if (!this.canPersonalizeColumns() || this.personalizationView || this.context.flowSettingsEnabled) return;
      // The engine's view holder survives header remounts caused by asynchronous column updates.
      const view: FlowModel['context']['view'] & Promise<unknown> = this.context.viewer.dialog({
        title: 'Колонки',
        closable: true,
        destroyOnClose: true,
        styles: { body: { maxHeight: '65vh', overflowY: 'auto' } },
        content: (currentView) => <ColumnSettingsDialog model={this} view={currentView} />,
      });
      this.personalizationView = view;
      try {
        await view;
      } finally {
        if (this.personalizationView === view) this.personalizationView = undefined;
      }
    }

    closePersonalizationSettings(): void {
      this.personalizationView?.destroy?.();
      this.personalizationView = undefined;
    }

    getProjectedHeader(uid: string, label: string, defaultWidth: number, title: React.ReactNode) {
      if (this.context.flowSettingsEnabled) return { width: defaultWidth, title };
      const controller = this.personalization;
      const width = controller.getWidth(uid, defaultWidth);
      return {
        width: controller.matches(this.getPersonalizationIdentity(), this.getPersonalizationOwner())
          ? width
          : defaultWidth,
        title: (
          <ColumnWidthHeader
            table={this}
            controller={controller}
            columnUid={uid}
            defaultWidth={defaultWidth}
            title={label}
          >
            {title}
          </ColumnWidthHeader>
        ),
      };
    }

    getColumns(): ReturnType<TableBlockModel['getColumns']> {
      if (!this.canPersonalizeColumns() || this.context.flowSettingsEnabled) return super.getColumns();
      const controller = this.personalization;
      // Subscribe during the first projection, before activation has loaded the current owner's preferences.
      const current = controller.state.data;
      const data =
        current && controller.matches(this.getPersonalizationIdentity(), this.getPersonalizationOwner())
          ? current
          : null;
      return projectTableColumns(this, data, this.personalColumns, this.withColumnDrag);
    }

    getPersonalizableColumns(): PersonalizableColumn[] {
      const data = this.personalController?.state.data;
      return data ? personalizationChoices(this, data) : [];
    }

    async captureColumnSettings(): Promise<ColumnSettings> {
      const identity = this.getPersonalizationIdentity();
      const owner = this.getPersonalizationOwner();
      if (!this.personalization.matches(identity, owner)) await this.personalization.activate(identity, owner);
      else await this.personalization.reload();
      const state = this.personalization.state;
      if (
        !this.personalization.matches(identity, owner) ||
        !state.data ||
        state.error ||
        state.isLoading ||
        state.isSaving
      ) {
        throw new Error('Не удалось получить актуальные настройки колонок. Повторите попытку');
      }
      const draft = normalizeDraft(state.data.settings, this.getPersonalizableColumns());
      const columnWidths = { ...draft.columnWidths };
      const allowed = state.data.resizableColumnUids || state.data.columns.map((column) => column.uid);
      this.mapSubModels('columns', (column) => {
        const width = column.getColumnProps()?.width;
        if (
          columnWidths[column.uid] === undefined &&
          allowed.includes(column.uid) &&
          typeof width === 'number' &&
          Number.isInteger(width) &&
          width >= MIN_COLUMN_WIDTH &&
          width <= MAX_COLUMN_WIDTH
        ) {
          columnWidths[column.uid] = width;
        }
      });
      return { ...draft, columnWidths };
    }

    renderPersonalizationActions(): React.ReactNode {
      return null;
    }

    renderPersonalizationPanel(): React.ReactNode {
      return null;
    }

    renderComponent(): ReturnType<TableBlockModel['renderComponent']> {
      const rendered = super.renderComponent();
      if (!this.canPersonalizeColumns() || this.context.flowSettingsEnabled || rendered.type !== React.Fragment)
        return rendered;

      // NocoBase 2.0.60 exposes only a right-hand action slot. Extend its native left Space
      // without replacing the table renderer or inserting an action into the saved schema.
      const [provider, ...content] = React.Children.toArray(rendered.props.children);
      if (!React.isValidElement<{ children?: React.ReactNode }>(provider)) return rendered;
      const toolbar = provider.props.children;
      if (!React.isValidElement<{ children?: React.ReactNode }>(toolbar)) return rendered;
      const [leftActions, ...rightActions] = React.Children.toArray(toolbar.props.children);
      if (!React.isValidElement<{ children?: React.ReactNode }>(leftActions) || leftActions.type !== Space)
        return rendered;

      const personalizedActions = React.cloneElement(
        leftActions,
        undefined,
        this.renderPersonalizationActions(),
        leftActions.props.children,
      );
      const personalized = React.cloneElement(
        rendered,
        undefined,
        React.cloneElement(
          provider,
          undefined,
          React.cloneElement(toolbar, undefined, personalizedActions, ...rightActions),
        ),
        this.renderPersonalizationPanel(),
        ...content,
      );
      // A surrounding block can project native rows without replacing the table,
      // its column models, personalization, templates or configured actions.
      const decorate = this.context.decorateTableElement as
        | ((element: React.ReactElement, model: TableBlockModel) => React.ReactElement)
        | undefined;
      return !isSelector && typeof decorate === 'function' ? decorate(personalized, this) : personalized;
    }
  };
}

export class PersonalizedTableBlockModel extends withPersonalizedColumns(TableBlockModel) {}
export class PersonalizedTableSelectModel extends withPersonalizedColumns(TableSelectModel) {}

// FlowModel metadata belongs to each constructor and is not inherited by replacement classes.
const tableBlockMeta = TableBlockModel.meta;
const tableSelectMeta = TableSelectModel.meta;
if (!tableBlockMeta || !tableSelectMeta) {
  throw new Error('Table model metadata is not registered');
}
PersonalizedTableBlockModel.define(tableBlockMeta);
PersonalizedTableSelectModel.define(tableSelectMeta);
