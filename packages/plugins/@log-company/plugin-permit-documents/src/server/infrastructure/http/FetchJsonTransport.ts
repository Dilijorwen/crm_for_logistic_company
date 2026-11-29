/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { RegistryError } from '../../domain/permit-document/RegistryErrors';
import type { JsonHttpRequest, JsonHttpResponse, JsonHttpTransport } from './JsonHttpTransport';
import { fetchRegistryResponse, isSuccessfulHttpStatus } from './RegistryHttp';

export class FetchJsonTransport implements JsonHttpTransport {
  async request(request: JsonHttpRequest): Promise<JsonHttpResponse> {
    const { status, headers, body } = await fetchRegistryResponse(request.url, {
      method: request.method,
      headers: {
        Accept: 'application/json',
        ...(request.body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...request.headers,
      },
      body: request.body === undefined ? undefined : JSON.stringify(request.body),
    });
    if (!isSuccessfulHttpStatus(status) || body.trim().length === 0) {
      return { status, headers, body: null };
    }
    try {
      return { status, headers, body: JSON.parse(body) as unknown };
    } catch {
      throw new RegistryError('INVALID_REGISTRY_RESPONSE', 'Registry returned invalid JSON.', false);
    }
  }
}
