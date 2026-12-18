/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { useState } from 'react';
import { WORKSPACE_DELETION_LIMIT, type WorkspaceDeletionRecord } from '../../../../shared/workspaceDeletion';
import type { DeletionProcess } from '../api/WorkspaceDeletionApi';

export interface RecordSelection<T extends WorkspaceDeletionRecord = WorkspaceDeletionRecord> {
  selected: ReadonlyMap<string, T>;
  inherited?: ReadonlySet<string>;
  isBusy: boolean;
  isAtLimit: boolean;
  toggle: (record: T, checked: boolean) => void;
}

type ManualRecords = Record<'runs' | 'shipments', Map<string, WorkspaceDeletionRecord>>;

function toggle<T extends WorkspaceDeletionRecord>(selected: Map<string, T>, record: T, checked: boolean) {
  const next = new Map(selected);
  if (checked) next.set(record.id, record);
  else next.delete(record.id);
  return next;
}

function included(processes: Map<string, DeletionProcess>, manual: ManualRecords) {
  const runs = new Map(manual.runs);
  const shipments = new Map(manual.shipments);
  const inherited = { runs: new Set<string>(), shipments: new Set<string>() };
  for (const process of processes.values()) {
    for (const run of process.runs) {
      runs.set(run.id, run);
      inherited.runs.add(run.id);
    }
    for (const shipment of process.shipments) {
      shipments.set(shipment.id, shipment);
      inherited.shipments.add(shipment.id);
    }
  }
  return { runs, shipments, inherited, total: runs.size + shipments.size };
}

export function useDeletionSelection(isBusy: boolean, setError: (message?: string) => void) {
  const [processes, setProcesses] = useState(new Map<string, DeletionProcess>());
  const [manual, setManual] = useState<ManualRecords>({ runs: new Map(), shipments: new Map() });
  const selected = included(processes, manual);
  const isAtLimit = selected.total >= WORKSPACE_DELETION_LIMIT;

  function recordSelection(key: keyof ManualRecords): RecordSelection {
    return {
      selected: selected[key],
      inherited: selected.inherited[key],
      isBusy,
      isAtLimit,
      toggle(record, checked) {
        setError();
        setManual((previous) => ({ ...previous, [key]: toggle(previous[key], record, checked) }));
      },
    };
  }

  const processSelection: RecordSelection<DeletionProcess> = {
    selected: processes,
    isBusy,
    isAtLimit: false,
    toggle(record, checked) {
      const next = toggle(processes, record, checked);
      if (included(next, manual).total > WORKSPACE_DELETION_LIMIT) {
        setError(`За один раз можно удалить до ${WORKSPACE_DELETION_LIMIT} ТС и карточек ДТ. Уменьшите выбор.`);
        return;
      }
      setError();
      setProcesses(next);
    },
  };

  function reset() {
    setProcesses(new Map());
    setManual({ runs: new Map(), shipments: new Map() });
    setError();
  }

  const input = {
    ...(processes.size && { processNumbers: [...processes.keys()] }),
    runIds: [...manual.runs.keys()].filter((id) => !selected.inherited.runs.has(id)),
    shipmentIds: [...manual.shipments.keys()].filter((id) => !selected.inherited.shipments.has(id)),
  };
  return {
    input,
    selected,
    processes,
    reset,
    processSelection,
    runSelection: recordSelection('runs'),
    shipmentSelection: recordSelection('shipments'),
  };
}
