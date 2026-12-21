/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { SearchOutlined } from '@ant-design/icons';
import { ActionModel, ActionSceneEnum } from '@nocobase/client';
import { observable, observer, useFlowSettingsContext } from '@nocobase/flow-engine';
import { App, Input, Spin, Transfer } from 'antd';
import type { InputRef } from 'antd';
import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  getConfigurableSearchFields,
  normalizedConfiguredFields,
  sameConfiguredFields,
  type SearchFieldOption,
} from './searchFields';
import {
  configureSearchQuery,
  type IndexedSearchTableResource,
  MINIMUM_SEARCH_LENGTH,
  normalizeSearchInput,
  SEARCH_DEBOUNCE_MS,
  TableIndexedSearchController,
} from '../lib/TableIndexedSearchController';

export { getConfigurableSearchFields };

interface CollectionSearchActionProps {
  searchPlaceholder?: string;
  searchWidth?: number;
  searchableFieldNames?: string[];
}

interface SearchFieldsTransferProps {
  value?: React.Key[];
  onChange?: (value: React.Key[]) => void;
}

function SearchFieldsTransfer(props: SearchFieldsTransferProps) {
  const { model } = useFlowSettingsContext();
  const options = getConfigurableSearchFields(model?.context?.blockModel?.collection);
  return (
    <Transfer<SearchFieldOption>
      dataSource={options}
      listStyle={{ width: 280, height: 360 }}
      render={(item) => item.title}
      showSearch
      targetKeys={props.value || []}
      onChange={(nextKeys) => props.onChange?.(nextKeys)}
    />
  );
}

function tableResource(model: CollectionSearchActionModel): IndexedSearchTableResource | null {
  const resource = model.context.blockModel?.resource as unknown;
  if (!resource || typeof resource !== 'object') {
    return null;
  }
  const candidate = resource as Partial<IndexedSearchTableResource>;
  return typeof candidate.runAction === 'function' && typeof candidate.setRefreshAction === 'function'
    ? (candidate as IndexedSearchTableResource)
    : null;
}

const CollectionSearchAction = observer(function CollectionSearchAction({
  model,
}: {
  model: CollectionSearchActionModel;
}) {
  const { message } = App.useApp();
  const resource = tableResource(model);
  const props = model.props as typeof model.props & CollectionSearchActionProps;
  const configuredFields = normalizedConfiguredFields(props.searchableFieldNames);
  const stableConfiguredFields = useRef(configuredFields);
  if (!sameConfiguredFields(stableConfiguredFields.current, configuredFields)) {
    stableConfiguredFields.current = configuredFields;
  }
  const searchableFieldNames = stableConfiguredFields.current;
  const inputRef = useRef<InputRef>(null);
  const term = model.searchInput;
  const [loading, setLoading] = useState(false);
  const controller = useMemo(
    () =>
      resource
        ? new TableIndexedSearchController(
            resource,
            ({ loading: nextLoading, error }) => {
              setLoading(nextLoading);
              if (error) {
                message.error('Не удалось выполнить поиск');
              }
            },
            SEARCH_DEBOUNCE_MS,
            { searchableFieldNames },
          )
        : null,
    [message, resource, searchableFieldNames],
  );

  useLayoutEffect(() => {
    if (controller) return model.bindSearchController(controller);
  }, [model, controller]);

  useLayoutEffect(() => {
    if (model.isSearchInputFocused) {
      inputRef.current?.focus({ cursor: 'end' });
    }
  }, [model]);

  if (!controller) {
    return null;
  }

  const handleSubmit = async (): Promise<void> => {
    await controller.submit(term);
  };
  return (
    <Input
      ref={inputRef}
      allowClear
      aria-label="Поиск по текущей коллекции"
      prefix={<SearchOutlined aria-hidden />}
      placeholder={props.searchPlaceholder || 'Поиск по всем данным'}
      status={term.trim().length > 0 && term.trim().length < MINIMUM_SEARCH_LENGTH ? 'warning' : undefined}
      style={{ width: props.searchWidth || 280 }}
      value={term}
      onChange={(event) => {
        const value = event.target.value;
        model.searchInput = value;
        controller.schedule(value);
      }}
      onPressEnter={handleSubmit}
      onFocus={() => {
        model.isSearchInputFocused = true;
      }}
      onBlur={() => {
        model.isSearchInputFocused = false;
      }}
      suffix={
        <span style={{ display: 'inline-flex', justifyContent: 'center', width: 14 }}>
          {loading ? <Spin size="small" aria-label="Поиск выполняется" /> : null}
        </span>
      }
    />
  );
});

export class CollectionSearchActionModel extends ActionModel {
  static scene = ActionSceneEnum.collection;

  declare props: ActionModel['props'] & CollectionSearchActionProps;

  isSearchInputFocused = false;
  private readonly searchInputDraft = observable({ value: undefined as string | undefined });
  private searchController?: TableIndexedSearchController;

  enableEditTooltip = false;
  enableEditTitle = false;
  enableEditIcon = false;
  enableEditType = false;
  enableEditDanger = false;

  defaultProps: ActionModel['defaultProps'] & CollectionSearchActionProps = {
    searchPlaceholder: 'Поиск по всем данным',
    searchWidth: 280,
  };

  get searchInput(): string {
    const value = this.searchInputDraft.value ?? tableResource(this)?.getRequestParameter('searchTerm');
    return typeof value === 'string' ? value : '';
  }

  set searchInput(value: string) {
    this.searchInputDraft.value = value;
  }

  bindSearchController(controller: TableIndexedSearchController): () => void {
    this.searchController = controller;
    controller.observeFilters();
    return () => {
      controller.dispose();
      if (this.searchController === controller) this.searchController = undefined;
    };
  }

  getTemplateSearch(): string {
    return normalizeSearchInput(this.searchInput);
  }

  prepareTemplateSearch(value: string): boolean {
    this.searchInput = value;
    if (this.searchController) return this.searchController.prepareTemplateSearch(value);
    const resource = tableResource(this);
    return resource
      ? configureSearchQuery(resource, value, normalizedConfiguredFields(this.props.searchableFieldNames))
      : false;
  }

  getAclActionName() {
    return 'list';
  }

  render() {
    return <CollectionSearchAction model={this} />;
  }
}

CollectionSearchActionModel.define({
  label: 'Поиск по коллекции',
  sort: 80,
});

CollectionSearchActionModel.registerFlow({
  key: 'collectionSearchSettings',
  title: 'Настройки поиска',
  steps: {
    appearance: {
      title: 'Строка поиска',
      uiSchema: {
        searchPlaceholder: {
          type: 'string',
          title: 'Подсказка в строке поиска',
          'x-decorator': 'FormItem',
          'x-component': 'Input',
        },
        searchWidth: {
          type: 'number',
          title: 'Ширина строки поиска',
          'x-decorator': 'FormItem',
          'x-component': 'InputNumber',
          'x-component-props': { min: 200, max: 600, step: 20 },
        },
      },
      defaultParams(ctx) {
        return {
          searchPlaceholder: ctx.model.props.searchPlaceholder || 'Поиск по всем данным',
          searchWidth: ctx.model.props.searchWidth || 280,
        };
      },
      handler(ctx, params) {
        ctx.model.setProps({
          searchPlaceholder:
            typeof params.searchPlaceholder === 'string' ? params.searchPlaceholder : 'Поиск по всем данным',
          searchWidth: typeof params.searchWidth === 'number' ? params.searchWidth : 280,
        });
      },
    },
    searchableFields: {
      title: 'Поля поиска',
      uiSchema: {
        searchableFieldNames: {
          type: 'array',
          title: 'Поиск выполняется по выбранным полям',
          required: true,
          'x-decorator': 'FormItem',
          'x-component': SearchFieldsTransfer,
        },
      },
      defaultParams(ctx) {
        const configured = normalizedConfiguredFields(ctx.model.props.searchableFieldNames);
        return {
          searchableFieldNames:
            configured ?? getConfigurableSearchFields(ctx.blockModel?.collection).map((field) => field.key),
        };
      },
      handler(ctx, params) {
        ctx.model.setProps({
          searchableFieldNames: normalizedConfiguredFields(params.searchableFieldNames) || [],
        });
      },
    },
  },
});
