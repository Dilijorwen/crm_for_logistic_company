/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React, { useState } from 'react';
import { RecordSelectFieldModel, useAPIClient, useRequest } from '@nocobase/client';
import { Alert, Pagination, Select } from 'antd';
import { workspaceAnchors } from '../../shared/lib';

type Vehicle = {
  id: string | number;
  run_number?: string | number;
  registration_number_input?: string;
  vehicle?: { registration_number?: string };
};

function label(item: Vehicle) {
  const number = String(item.run_number ?? '').trim();
  return (
    [number && '№' + number, item.registration_number_input || item.vehicle?.registration_number]
      .filter(Boolean)
      .join(' · ') || 'ТС недоступно'
  );
}

export function vehicleSearch(query: string, currentId?: string | number) {
  const term = query.trim().replace(/^№\s*/, '');
  const excludeCurrent = /^[1-9]\d*$/.test(String(currentId)) ? { id: { $ne: currentId } } : undefined;
  if (!term) return excludeCurrent;
  return {
    ...excludeCurrent,
    $or: [
      ...(/^\d+$/.test(term) && Number(term) <= 2147483647 ? [{ run_number: Number(term) }] : []),
      { vehicle: { registration_number: { $includes: term } } },
    ],
  };
}

type VehiclePage = { data: Vehicle[]; meta?: { count: number } };
type VehicleProps = {
  id?: string;
  disabled?: boolean;
  allowEdit?: boolean;
  allowMultiple?: boolean;
  readOnly?: boolean;
  model: ReexportVehicleFieldModel;
  value?: Vehicle[] | null;
  onChange?: (rows: Vehicle[]) => void;
  currentId?: string | number;
};
function ReexportVehicles({
  id,
  disabled,
  readOnly,
  allowEdit,
  allowMultiple,
  value,
  onChange,
  currentId,
  model,
}: VehicleProps) {
  const api = useAPIClient();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const selected = Array.isArray(value) ? value : [];
  const needsLabels = selected
    .filter(
      (item) => item.run_number == null || (!item.registration_number_input && !item.vehicle?.registration_number),
    )
    .map((item) => item.id);
  const load = async (filter: object | undefined, pageNumber?: number, sort?: string[]) => {
    const response = await api.resource('transport_runs').list({
      filter,
      fields: ['id', 'run_number', 'registration_number_input'],
      appends: ['vehicle'],
      sort,
      ...(pageNumber ? { page: pageNumber, pageSize: 25 } : { paginate: false }),
    });
    return response.data as VehiclePage;
  };
  const labels = useRequest<VehiclePage>(() => load({ id: { $in: needsLabels } }), {
    ready: !!needsLabels.length,
    refreshDeps: [needsLabels.join(',')],
  });
  const searchKey = JSON.stringify([query, page, currentId]);
  const result = useRequest<VehiclePage & { searchKey: string }>(
    async () => {
      const { filter, sort } = await model.vehicleQuery(query, currentId);
      return { ...(await load(filter, page, sort)), searchKey };
    },
    {
      ready: open,
      refreshDeps: [searchKey],
      debounceWait: 180,
    },
  );
  const current = !result.error && result.data?.searchKey === searchKey ? result.data : undefined;
  const rows = current?.data ?? [];
  const byId = new Map([...selected, ...(labels.data?.data ?? []), ...rows].map((item) => [String(item.id), item]));
  return (
    <Select
      mode="multiple"
      showSearch
      allowClear
      filterOption={false}
      disabled={disabled || readOnly || allowEdit === false}
      maxCount={allowMultiple === false ? 1 : undefined}
      id={id}
      style={{ width: '100%' }}
      placeholder="Номер в CRM или госномер"
      labelInValue
      value={selected.map((item) => ({ value: String(item.id), label: label(byId.get(String(item.id)) ?? item) }))}
      options={rows.map((item) => ({ value: String(item.id), label: label(item) }))}
      onChange={(items) =>
        onChange?.(items.map((item) => byId.get(String(item.value))).filter((item): item is Vehicle => !!item))
      }
      onSearch={(text) => {
        setQuery(text);
        setPage(1);
      }}
      onDropdownVisibleChange={(visible) => {
        setOpen(visible);
        if (!visible) {
          setPage(1);
          setQuery('');
        }
      }}
      loading={result.loading || labels.loading}
      dropdownRender={(menu) => (
        <>
          {(result.error || labels.error) && <Alert type="error" message="Не удалось загрузить ТС" />}
          {menu}
          {(current?.meta?.count ?? 0) > 25 && (
            <div onMouseDown={(event) => event.preventDefault()}>
              <Pagination
                simple
                size="small"
                current={page}
                pageSize={25}
                total={current?.meta?.count}
                onChange={setPage}
                showSizeChanger={false}
              />
            </div>
          )}
        </>
      )}
    />
  );
}

export class ReexportVehicleFieldModel extends RecordSelectFieldModel {
  async vehicleQuery(query: string, currentId?: string | number) {
    await this.applyFlow('selectSettings');
    const scope = this.resource.getFilter();
    const sort = this.resource.getSort();
    const search = vehicleSearch(query, currentId);
    return {
      filter: scope && search ? { $and: [scope, search] } : scope || search,
      sort: sort.length ? sort : ['-run_number'],
    };
  }

  render() {
    return (
      <ReexportVehicles {...this.props} model={this} currentId={workspaceAnchors(this.context.view?.inputArgs).runId} />
    );
  }
}
