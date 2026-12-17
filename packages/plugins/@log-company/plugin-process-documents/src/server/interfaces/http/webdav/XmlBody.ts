/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Context } from '@nocobase/actions';
import { DavError } from './DrivePath';

export async function readXmlBody(ctx: Context, maxBytes = 16 * 1024) {
  if (ctx.request.length > maxBytes) throw new DavError(413);
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of ctx.req) {
    size += chunk.length;
    if (size > maxBytes) throw new DavError(413);
    chunks.push(chunk);
  }
  if (!ctx.req.complete || (ctx.request.length != null && ctx.request.length !== size)) throw new DavError(400);
  return Buffer.concat(chunks).toString('utf8');
}
