/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { createHash, randomBytes } from 'node:crypto';
import type { LinkCodes } from '../application/TelegramLinks';

export const linkCodes: LinkCodes = {
  create: () => randomBytes(32).toString('base64url'),
  digest: (code) => createHash('sha256').update(code).digest('hex'),
};
