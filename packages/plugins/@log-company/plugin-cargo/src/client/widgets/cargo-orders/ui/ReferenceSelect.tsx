/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React, { useState } from 'react';
import { useAPIClient, useRequest } from '@nocobase/client';
import { Alert, Pagination, Select } from 'antd';
import { Directory, getReference, Identifier, listReferences, Page, Reference } from '../../../entities/cargo';

export function ReferenceSelect({
  directory,
  value,
  onChange,
  disabled,
  onLabelChange,
  id,
}: {
  directory: Directory;
  value?: Identifier;
  onChange?: (id: Identifier) => void;
  disabled?: boolean;
  onLabelChange?: (label?: string) => void;
  id?: string;
}) {
  const api = useAPIClient();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const options = useRequest<Page<Reference>>(() => listReferences(api, directory, query, page), {
    ready: open,
    refreshDeps: [directory, query, page],
    debounceWait: 200,
  });
  const selected = useRequest<Reference | undefined>(
    () => (value == null ? Promise.resolve(undefined) : getReference(api, directory, value)),
    {
      ready: value != null && !options.data?.data.some((item) => String(item.id) === String(value)),
      refreshDeps: [directory, value],
    },
  );
  const rows = options.data?.data ?? [];
  const selectedText = String(selected.data?.id) === String(value) ? selected.data?.name : undefined;
  const choices = rows.map((item) => ({ label: item.name, value: String(item.id) }));
  const name = choices.find((option) => option.value === String(value))?.label ?? selectedText;
  React.useEffect(() => {
    onLabelChange?.(name);
  }, [name, onLabelChange]);
  if (value != null && !choices.some((option) => option.value === String(value))) {
    choices.push({
      value: String(value),
      label: selectedText || (selected.error ? 'Название недоступно' : 'Загрузка названия…'),
    });
  }
  return (
    <Select
      id={id}
      disabled={disabled}
      value={value == null ? undefined : String(value)}
      onChange={onChange}
      showSearch
      filterOption={false}
      onSearch={(input) => {
        setQuery(input);
        setPage(1);
      }}
      onDropdownVisibleChange={setOpen}
      loading={options.loading || selected.loading}
      options={choices}
      placeholder="Выберите из справочника"
      dropdownRender={(menu) => (
        <>
          {options.error && <Alert type="error" message="Не удалось загрузить справочник" />}
          {menu}
          {(options.data?.meta.count ?? 0) > 20 && (
            <div onMouseDown={(event) => event.preventDefault()}>
              <Pagination
                size="small"
                simple
                current={page}
                total={options.data?.meta.count}
                pageSize={20}
                onChange={setPage}
              />
            </div>
          )}
        </>
      )}
    />
  );
}
