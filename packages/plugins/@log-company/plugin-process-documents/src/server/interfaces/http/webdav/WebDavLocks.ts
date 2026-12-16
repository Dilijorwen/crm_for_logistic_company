/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Context } from '@nocobase/actions';
import { randomUUID } from 'node:crypto';
import { SaxesParser } from 'saxes';
import type { DriveEntry, DriveFile } from '../../../application/DocumentDrive';
import { DavError, drivePath, href } from './DrivePath';

const exclusiveWrite = '<D:lockscope><D:exclusive/></D:lockscope><D:locktype><D:write/></D:locktype>';
export const supportedLock = '<D:lockentry>' + exclusiveWrite + '</D:lockentry>';
const maximumSeconds = 3600;

interface FileLock {
  userId: string;
  token: string;
  expires: number;
  path: string;
}

function timeout(header: string): number {
  if (!header) return maximumSeconds;
  for (const value of header.split(',')) {
    if (/^infinite$/i.test(value.trim())) return maximumSeconds;
    const match = /^Second-(\d+)$/i.exec(value.trim());
    if (match && Number(match[1]) > 0) return Math.min(Number(match[1]), maximumSeconds);
  }
  throw new DavError(400);
}

function activeLock(lock: FileLock, uri: string, includeToken: boolean) {
  const seconds = Math.max(1, Math.ceil((lock.expires - Date.now()) / 1000));
  const token = includeToken ? '<D:locktoken><D:href>' + lock.token + '</D:href></D:locktoken>' : '';
  return (
    '<D:activelock>' +
    exclusiveWrite +
    '<D:depth>0</D:depth><D:timeout>Second-' +
    seconds +
    '</D:timeout>' +
    token +
    '<D:lockroot><D:href>' +
    uri +
    '</D:href></D:lockroot></D:activelock>'
  );
}

// Only accept a positive lock condition on this resource. A token in a negation,
// a different resource tag or a second condition must never authorize a write.
function condition(ctx: Context, path: string[]): string | undefined {
  const header = ctx.get('if');
  if (!header) return;
  const match = /^(?:<([^<>]+)>\s*)?\(\s*<(opaquelocktoken:[\w-]+)>\s*\)$/i.exec(header.trim());
  if (!match) throw new DavError(412);
  if (match[1]) {
    const remote = /^https:\/\/([^/]+)(\/.*)$/i.exec(match[1]);
    if (remote && remote[1].toLowerCase() !== ctx.get('x-crm-dav-host').toLowerCase()) throw new DavError(412);
    const tagged = drivePath(remote ? remote[2] : match[1]);
    if (tagged.join('/').toLowerCase() !== path.join('/').toLowerCase()) throw new DavError(412);
  }
  return match[2];
}

async function isLockRefresh(ctx: Context) {
  const maxBytes = 16 * 1024;
  if (ctx.request.length > maxBytes) throw new DavError(413);
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of ctx.req) {
    size += chunk.length;
    if (size > maxBytes) throw new DavError(413);
    chunks.push(chunk);
  }
  if (!ctx.req.complete || (ctx.request.length != null && ctx.request.length !== size)) throw new DavError(400);
  if (!size) return true;
  const parser = new SaxesParser({ xmlns: true });
  const stack: string[] = [];
  const seen = new Set<string>();
  const fail = (): never => {
    throw new DavError(400);
  };
  parser.on('doctype', fail);
  parser.on('error', fail);
  parser.on('text', (text) => {
    if (stack[1] !== 'owner' && text.trim()) fail();
  });
  parser.on('opentag', ({ local, uri }) => {
    const parent = stack[stack.length - 1];
    if (stack.length > 8) fail();
    if (stack[1] !== 'owner') {
      if (uri !== 'DAV:' || seen.has(local)) fail();
      if (!parent && local !== 'lockinfo') fail();
      if (parent === 'lockinfo' && !['lockscope', 'locktype', 'owner'].includes(local)) fail();
      if (parent === 'lockscope' && local !== 'exclusive') fail();
      if (parent === 'locktype' && local !== 'write') fail();
      if (stack.length >= 3) fail();
      seen.add(local);
    }
    stack.push(local);
  });
  parser.on('closetag', () => stack.pop());
  parser.write(Buffer.concat(chunks).toString('utf8')).close();
  if (!seen.has('exclusive') || !seen.has('write')) fail();
  return false;
}

// One instance per WebDAV controller. Locks are short-lived protocol state;
// the CRM's own access and document version checks still apply to every write.
export class WebDavLocks {
  private readonly locks = new Map<string, FileLock>();
  private readonly pending = new Map<string, string>();

  private current(entry?: DriveEntry) {
    if (entry?.kind !== 'file') return;
    const lock = this.locks.get(entry.id);
    if (lock && lock.expires > Date.now()) return lock;
    this.locks.delete(entry.id);
  }

  discovery(entry: DriveEntry, path: string[]) {
    const lock = this.current(entry);
    return lock ? activeLock(lock, href(path, entry), false) : '';
  }

  check(ctx: Context, userId: string, path: string[], entry?: DriveEntry, writing = false) {
    const token = condition(ctx, path);
    const lock = this.current(entry);
    if (token && token !== lock?.token) throw new DavError(412);
    if (lock && (writing || token) && (!token || lock.userId !== userId)) throw new DavError(423);
    if (writing && entry?.kind === 'folder') {
      const prefix = path.join('/').toLowerCase() + '/';
      for (const child of this.locks.values()) {
        if (child.expires > Date.now() && child.path.startsWith(prefix)) throw new DavError(423);
      }
    }
  }

  private unlock(ctx: Context, entry: DriveFile, userId: string) {
    const lock = this.current(entry);
    if (!ctx.get('lock-token')) throw new DavError(400);
    if (!lock || ctx.get('lock-token') !== '<' + lock.token + '>') throw new DavError(409);
    if (lock.userId !== userId) throw new DavError(403);
    this.locks.delete(entry.id);
    ctx.status = 204;
  }

  private async lock(ctx: Context, entry: DriveFile, userId: string, path: string[]) {
    if (!entry.replace) throw new DavError(403);
    if (!['', '0', 'infinity'].includes(ctx.get('depth').toLowerCase())) throw new DavError(400);
    const refresh = await isLockRefresh(ctx);
    const token = condition(ctx, path);
    const lock = this.current(entry);
    if (refresh && (!lock || token !== lock.token)) throw new DavError(412);
    if (lock && (!refresh || lock.userId !== userId)) throw new DavError(423);
    if (!refresh && token) throw new DavError(412);
    const seconds = timeout(ctx.get('timeout'));
    const now = Date.now();
    const current = {
      userId,
      token: lock?.token ?? 'opaquelocktoken:' + randomUUID(),
      expires: now + seconds * 1000,
      path: path.join('/').toLowerCase(),
    };
    for (const [key, value] of this.locks) if (value.expires <= now) this.locks.delete(key);
    this.locks.set(entry.id, current);
    ctx.set('Lock-Token', '<' + current.token + '>');
    ctx.set('Timeout', 'Second-' + seconds);
    ctx.type = 'application/xml; charset=utf-8';
    ctx.status = 200;
    ctx.body =
      '<?xml version="1.0" encoding="utf-8"?><D:prop xmlns:D="DAV:"><D:lockdiscovery>' +
      activeLock(current, href(path, entry), true) +
      '</D:lockdiscovery></D:prop>';
  }

  async change(
    ctx: Context,
    method: string,
    userId: string,
    path: string[],
    entry: DriveEntry | undefined,
    mutate: () => Promise<void>,
  ) {
    const name = path.join('/').toLowerCase();
    const id = entry?.kind === 'file' ? 'file:' + entry.id : 'path:' + name;
    // Reserve the path across awaits, including the upload stream and database commit.
    if (this.pending.has(id)) throw new DavError(423);
    for (const busy of this.pending.values()) {
      if (busy === name || busy.startsWith(name + '/') || name.startsWith(busy + '/')) throw new DavError(423);
    }
    this.pending.set(id, name);
    try {
      if (method === 'LOCK' || method === 'UNLOCK') {
        if (!entry) throw new DavError(404);
        if (entry.kind !== 'file') throw new DavError(405);
        if (method === 'UNLOCK') this.unlock(ctx, entry, userId);
        else await this.lock(ctx, entry, userId, path);
        return;
      }

      this.check(ctx, userId, path, entry, true);
      await mutate();
      if (entry?.kind === 'file' && (method === 'DELETE' || method === 'MOVE')) this.locks.delete(entry.id);
    } finally {
      this.pending.delete(id);
    }
  }
}
