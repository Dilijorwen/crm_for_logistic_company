/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { RegistryError } from '../../domain/permit-document/RegistryErrors';
import type { TextHttpResponse } from './TextHttpTransport';

const REQUEST_TIMEOUT_MILLISECONDS = 15_000;
const RETRY_DELAYS_MILLISECONDS = [300, 1_000];

export function isSuccessfulHttpStatus(status: number): boolean {
  return status >= 200 && status < 300;
}

export function isTemporaryHttpStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500;
}

export function assertRegistryHttpSuccess(status: number, description: string): void {
  if (isSuccessfulHttpStatus(status)) {
    return;
  }
  const isTemporary = isTemporaryHttpStatus(status);
  throw new RegistryError(
    isTemporary ? 'REGISTRY_TEMPORARY_UNAVAILABLE' : 'INVALID_REGISTRY_RESPONSE',
    `${description} failed with HTTP ${status}.`,
    isTemporary,
  );
}

export async function fetchRegistryResponse(url: string, options: RequestInit): Promise<TextHttpResponse> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= RETRY_DELAYS_MILLISECONDS.length; attempt += 1) {
    try {
      const response = await fetch(url, { ...options, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MILLISECONDS) });
      if (!isTemporaryHttpStatus(response.status) || attempt === RETRY_DELAYS_MILLISECONDS.length) {
        return {
          status: response.status,
          headers: Object.fromEntries(response.headers.entries()),
          body: await response.text(),
        };
      }
      await response.body?.cancel();
    } catch (error) {
      lastError = error;
    }
    const delay = RETRY_DELAYS_MILLISECONDS[attempt];
    if (delay !== undefined) {
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
  throw new RegistryError(
    'REGISTRY_TEMPORARY_UNAVAILABLE',
    lastError instanceof Error ? lastError.name : 'Network request failed.',
    true,
  );
}
