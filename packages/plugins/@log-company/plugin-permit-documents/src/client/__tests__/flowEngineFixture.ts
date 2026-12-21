/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { DataSourceManager, FlowModel, type FlowEngine, type ModelConstructor } from '@nocobase/flow-engine';

function isModelConstructor(value: unknown): value is ModelConstructor {
  return typeof value === 'function' && value.prototype instanceof FlowModel;
}

// Some native subclasses narrow title to undefined, although they inherit the runtime FlowModel constructor.
export function registerNativeModels(engine: FlowEngine, models: Record<string, unknown>) {
  for (const [name, model] of Object.entries(models)) {
    if (!isModelConstructor(model)) throw new Error(`${name} не наследует FlowModel`);
    engine.registerModels({ [name]: model });
  }
}

export function createMainDataSource(engine: FlowEngine) {
  const manager = new DataSourceManager();
  manager.setFlowEngine(engine);
  manager.addDataSource({ key: 'main' });
  engine.context.defineProperty('dataSourceManager', { value: manager });
  const source = manager.getDataSource('main');
  if (!source) throw new Error('В FlowEngine отсутствует основной источник данных');
  return source;
}
