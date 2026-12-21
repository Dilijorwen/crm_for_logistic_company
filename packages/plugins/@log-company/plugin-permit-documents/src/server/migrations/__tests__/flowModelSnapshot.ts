/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Model } from '@nocobase/database';
import type { FlowModelRepository } from '../../../../../../@nocobase/plugin-flow-engine/src/server/repository';

export async function flowModelSnapshot(repository: FlowModelRepository) {
  const models: Model[] = await repository.find({ sort: ['uid'] });
  return models.map((model) => model.toJSON());
}
