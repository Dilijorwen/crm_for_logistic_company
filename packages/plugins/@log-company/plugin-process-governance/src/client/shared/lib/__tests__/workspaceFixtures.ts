/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { APIClient } from '@nocobase/client';
import { FlowModel, type ModelConstructor } from '@nocobase/flow-engine';

type ClientRequest = Parameters<APIClient['request']>[0];

export function httpRequests(request: { mock: { calls: readonly [ClientRequest, ...unknown[]][] } }, url = '') {
  return request.mock.calls.flatMap(([config]) => ('url' in config && config.url?.includes(url) ? [config] : []));
}

export function requireModel<T>(model: unknown, Type: abstract new (...args: never[]) => T): T {
  if (!(model instanceof Type)) throw new Error(`Ожидалась модель ${Type.name}`);
  return model;
}

export function assertModelConstructor(Type: unknown): asserts Type is ModelConstructor {
  if (typeof Type !== 'function' || !(Type.prototype instanceof FlowModel)) {
    throw new Error('Для регистрации требуется класс модели FlowEngine');
  }
}
