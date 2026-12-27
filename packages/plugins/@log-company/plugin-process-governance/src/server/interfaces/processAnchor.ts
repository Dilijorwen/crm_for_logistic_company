/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { AsyncLocalStorage } from 'node:async_hooks';

// Repository hooks can receive a clone of the request context. Scope the checked anchor to the create action.
export const processAnchor = new AsyncLocalStorage<string>();

// The first row in a new process supplies the anchor for the rest of the same transaction.
export const creatingProcess = new AsyncLocalStorage<{ id?: string }>();

// The native update opens its own transaction after pre-actions have checked the form.
export const runShipmentSnapshot = new AsyncLocalStorage<{ runId: string; shipmentIds: ReadonlySet<string> }>();
