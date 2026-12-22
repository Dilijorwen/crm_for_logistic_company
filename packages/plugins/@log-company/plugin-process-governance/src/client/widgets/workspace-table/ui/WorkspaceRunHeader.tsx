/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { Button, Tooltip, Typography } from 'antd';
import React from 'react';
import { TRANSPORT_TYPE_LABELS, type TransportType } from '../../../../shared/transport';
import { transportIcon } from '../../../shared/ui';
import { openWorkspaceRun } from '../../../features/workspace-actions';
import type { WorkspaceRunGroup } from '../model/workspaceGroups';
import { useWorkspaceTable } from '../model/WorkspaceTableContext';

export { transportIcon };

export function rowText(row: Record<string, unknown>, field: string, fallback = '—'): string {
  const value = row[field];
  return typeof value === 'string' || typeof value === 'number' ? String(value) : fallback;
}

interface RunHeaderProps {
  group: WorkspaceRunGroup;
  folded?: boolean;
  sourceSelected?: string;
  onReexport?(source: string): void;
}

export function WorkspaceRunHeader({ group, folded, sourceSelected, onReexport }: RunHeaderProps) {
  const state = useWorkspaceTable();
  const { row } = group;
  const selected =
    state.selectedView === 'vehicle' && (state.overviewRequest?.target ?? state.selectedRunId) === group.id;
  const plate = rowText(row, 'registration_number', 'ТС');
  const type = row.transport_type as TransportType;
  if (state.client) {
    const vehicle =
      rowText(row, 'registration_number', '').trim() || (row.run_number ? 'ТС №' + row.run_number : 'ТС без номера');
    const { openRow } = state.client;
    if (!openRow)
      return (
        <span data-run-id={group.id} className="lc-client-vehicle">
          {type && transportIcon(type)}
          <span>{vehicle}</span>
        </span>
      );
    return (
      <Button
        type="link"
        size="small"
        data-run-id={group.id}
        icon={type && transportIcon(type)}
        onClick={() => openRow(row)}
      >
        {vehicle}
      </Button>
    );
  }
  const vehicles = group.trip?.vehicles ?? [];
  const sources = vehicles.find((vehicle) => vehicle.id === group.id)?.sourceIds ?? [];
  const open = () => openWorkspaceRun(state.table, group.id, row.id);
  return (
    <div className={`lc-workspace-run-group${selected ? ' is-selected' : ''}`}>
      <div
        className="lc-workspace-run-header"
        data-run-id={group.id}
        role="group"
        tabIndex={0}
        aria-label={`Выбрать ТС ${plate}`}
        onClick={(event) => {
          event.stopPropagation();
          state.selectRun(group.id, 'vehicle');
        }}
        onKeyDown={(event) => {
          if (event.target === event.currentTarget && ['Enter', ' '].includes(event.key)) {
            event.preventDefault();
            event.stopPropagation();
            state.selectRun(group.id, 'vehicle');
          }
        }}
      >
        {type && (
          <span className="lc-workspace-transport-icon" role="img" aria-label={TRANSPORT_TYPE_LABELS[type]}>
            {transportIcon(type)}
          </span>
        )}
        <div className="lc-workspace-run-title">
          <Typography.Link
            strong
            onClick={(event) => {
              event.stopPropagation();
              return open();
            }}
          >
            {plate}
          </Typography.Link>
          {!folded &&
            vehicles
              .filter((vehicle) => sources.includes(vehicle.id))
              .map((source) => {
                const label = 'Реэкспорт из ТС' + (source.registration_number ? ' ' + source.registration_number : '');
                return (
                  <Tooltip title={label} key={source.id}>
                    <button
                      type="button"
                      className="lc-workspace-reexport"
                      aria-label={label}
                      aria-pressed={sourceSelected === source.id}
                      onClick={(event) => {
                        event.stopPropagation();
                        if (onReexport) onReexport(source.id);
                        else state.selectRun(group.id, 'vehicle', source.id);
                      }}
                    >
                      ↳ Реэкспорт
                    </button>
                  </Tooltip>
                );
              })}
        </div>
      </div>
    </div>
  );
}
