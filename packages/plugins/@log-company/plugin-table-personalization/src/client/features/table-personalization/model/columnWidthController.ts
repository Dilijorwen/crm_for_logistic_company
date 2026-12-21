/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { FlowModel } from '@nocobase/flow-engine';
import { TablePersonalizationApi } from '../api/TablePersonalizationApi';
import { PersonalizationController } from './PersonalizationController';

export type WidthHeaderTable = Pick<FlowModel, 'uid' | 'parent' | 'context'>;
const tableControllers = new WeakMap<WidthHeaderTable, { controller: PersonalizationController; headers: number }>();

export function getWidthController(table: FlowModel): PersonalizationController {
  const usesColumnSettings = table.use !== 'TableSelectModel' || table.props.personalizeColumns === true;
  const shared = usesColumnSettings ? Reflect.get(table, 'personalization') : undefined;
  if (shared instanceof PersonalizationController) return shared;
  let entry = tableControllers.get(table);
  if (!entry) {
    entry = { controller: new PersonalizationController(new TablePersonalizationApi(table.context.api)), headers: 0 };
    tableControllers.set(table, entry);
  }
  return entry.controller;
}

export function retainWidthHeader(table: WidthHeaderTable): () => void {
  const entry = tableControllers.get(table);
  if (!entry) return () => undefined;
  entry.headers++;
  return () => {
    if (--entry.headers === 0) entry.controller.stop();
  };
}
