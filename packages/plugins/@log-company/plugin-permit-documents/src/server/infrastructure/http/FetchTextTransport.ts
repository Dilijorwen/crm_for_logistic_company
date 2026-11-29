/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { fetchRegistryResponse } from './RegistryHttp';
import type { TextHttpRequest, TextHttpResponse, TextHttpTransport } from './TextHttpTransport';

export class FetchTextTransport implements TextHttpTransport {
  request(request: TextHttpRequest): Promise<TextHttpResponse> {
    return fetchRegistryResponse(request.url, {
      method: request.method,
      headers: { Accept: 'text/html,application/xhtml+xml', ...request.headers },
    });
  }
}
