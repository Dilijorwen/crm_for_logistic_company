/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React, { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import { observable, reaction } from '@formily/reactive';
import { FilterGroup, VariableFilterItem } from '@nocobase/client';
import { observer } from '@nocobase/flow-engine';
import type { FlowModel } from '@nocobase/flow-engine';
import { Alert, ConfigProvider, Spin, Typography } from 'antd';
import type { SavedFilter } from '../../../../shared/filterTemplates';
import type { TableTemplateHost } from '../model/TableTemplateHost';
import { configuredFilterFields, createTemplateFilterModel } from '../model/templateFields';

interface TemplateFilterEditorProps {
  model: Pick<TableTemplateHost, 'getTemplateFilterModel' | 'getPersonalizationOwner'>;
  value: SavedFilter;
  onChange: (value: SavedFilter) => void;
  disabled: boolean;
}

// VariableFilterItem дописывает noValue: false при загрузке обычных условий.
function snapshot({ logic, items }: SavedFilter): SavedFilter {
  return {
    logic,
    items: items.map((item) => {
      if ('items' in item) return snapshot(item);
      const { noValue, ...condition } = item;
      return noValue ? item : condition;
    }),
  };
}

export const TemplateFilterEditor = observer(({ model, value, onChange, disabled }: TemplateFilterEditorProps) => {
  const table = model.getTemplateFilterModel();
  const owner = model.getPersonalizationOwner();
  const configured = configuredFilterFields(table);
  const [filterModel, setFilterModel] = useState<FlowModel | null | 'error'>();
  const [draft] = useState(() => observable(JSON.parse(JSON.stringify(value)) as SavedFilter));

  useEffect(() => {
    let active = true;
    setFilterModel(undefined);
    createTemplateFilterModel(table, configured)
      .then((next) => active && setFilterModel(next))
      .catch(() => active && setFilterModel('error'));
    return () => {
      active = false;
    };
  }, [table, owner, configured]);

  // FilterGroup и VariableFilterItem меняют вложенные объекты по ссылке. Сохраняем
  // ссылки при вводе, иначе редактор NocoBase пересоздаёт строку и теряет фокус.
  useLayoutEffect(() => {
    const serialized = JSON.stringify(snapshot(value));
    if (JSON.stringify(snapshot(draft)) !== serialized) Object.assign(draft, JSON.parse(serialized) as SavedFilter);
    if (disabled) return;
    return reaction(
      () => JSON.stringify(snapshot(draft)),
      (next) => onChange(JSON.parse(next) as SavedFilter),
    );
  }, [draft, value, onChange, disabled]);

  const FilterItem = useCallback<NonNullable<React.ComponentProps<typeof FilterGroup>['FilterItem']>>(
    (props) => (filterModel && filterModel !== 'error' ? <VariableFilterItem {...props} model={filterModel} /> : null),
    [filterModel],
  );

  if (filterModel === undefined) return <Spin aria-label="Загрузка полей фильтра" />;
  if (filterModel === 'error') return <Alert type="error" message="Не удалось загрузить поля фильтра" />;
  if (!filterModel) return <Typography.Text type="secondary">Нет доступных полей для фильтрации</Typography.Text>;

  return (
    <ConfigProvider componentDisabled={disabled}>
      <fieldset
        disabled={disabled}
        aria-label="Условия фильтра"
        style={{ border: 0, padding: 0, margin: 0, minWidth: 0, overflowX: 'auto' }}
      >
        <FilterGroup value={draft} FilterItem={FilterItem} />
      </fieldset>
    </ConfigProvider>
  );
});
