/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { useFlowContext } from '@nocobase/flow-engine';
import type { ProcessModelContext, ProcessTarget } from './recordContext';
import { useRecordTarget, type RecordViewArgs } from './useRecordTarget';

type ProcessFlowContext = {
  view?: { inputArgs?: RecordViewArgs };
};

export function useShipmentTarget(
  modelContext?: ProcessModelContext,
  explicitProcessId?: string | number | null,
): ProcessTarget {
  const flowContext = useFlowContext<ProcessFlowContext>();
  const route = { kind: 'popup', viewInputArgs: flowContext?.view?.inputArgs } as const;
  return useRecordTarget('shipments', route, modelContext, explicitProcessId);
}
