/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { Model, type Database } from '@nocobase/database';
import flowModels from '../../@nocobase/plugin-flow-engine/src/server/collections/flowModels';
import flowModelTreePath from '../../@nocobase/plugin-flow-engine/src/server/collections/flowModelTreePath';
import { FlowSchemaModel } from '../../@nocobase/plugin-flow-engine/src/server/model';
import FlowModelRepository from '../../@nocobase/plugin-flow-engine/src/server/repository';

export type { FlowModelRepository };

// NocoBase models override Sequelize's set and sync signatures, but registerModels expects Sequelize constructors.
export function registerTestModels(db: Database, models: Record<string, { prototype: object }>) {
  for (const [name, model] of Object.entries(models)) {
    if (!(model.prototype instanceof Model)) throw new TypeError(name + ' must extend a NocoBase model');
  }
  db.registerModels(models as Parameters<Database['registerModels']>[0]);
}

export function registerFlowModels(db: Database) {
  registerTestModels(db, { FlowSchemaModel });
  db.registerRepositories({ FlowModelRepository });
  db.collection(flowModels);
  db.collection(flowModelTreePath);
}
