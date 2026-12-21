/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

export interface ResourceAction {
  actionName?: string;
  sourceId?: unknown;
  params?: Record<string, unknown>;
}

export { asRecord } from '../../shared/record';

export function httpError(status: number, message: string): Error {
  return Object.assign(new Error(message), { status, statusCode: status });
}
