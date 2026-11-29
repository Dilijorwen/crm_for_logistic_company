/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';
import type { CatalogSearchCursorCodec } from '../../application/SearchCatalogDocuments';

const nonceBytes = 12;
const tagBytes = 16;

export function createCatalogSearchCursorCodec(application: string, appSecret?: string): CatalogSearchCursorCodec {
  const key = createHmac('sha256', appSecret || randomBytes(32))
    .update(`log-company:catalog-search:${application}`)
    .digest();
  return {
    encode(position, scope) {
      const nonce = randomBytes(nonceBytes);
      const cipher = createCipheriv('aes-256-gcm', key, nonce);
      cipher.setAAD(Buffer.from(scope));
      const encrypted = Buffer.concat([cipher.update(position, 'utf8'), cipher.final()]);
      return Buffer.concat([nonce, cipher.getAuthTag(), encrypted]).toString('base64url');
    },
    decode(token, scope) {
      if (!/^[A-Za-z0-9_-]+$/.test(token)) return;
      const bytes = Buffer.from(token, 'base64url');
      if (bytes.length <= nonceBytes + tagBytes) return;
      try {
        const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, nonceBytes));
        decipher.setAAD(Buffer.from(scope));
        decipher.setAuthTag(bytes.subarray(nonceBytes, nonceBytes + tagBytes));
        return Buffer.concat([decipher.update(bytes.subarray(nonceBytes + tagBytes)), decipher.final()]).toString(
          'utf8',
        );
      } catch {
        // Authentication or decoding failed, so this is not a valid continuation for the request.
        return;
      }
    },
  };
}
