/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Context, Next } from '@nocobase/actions';
import type { Plugin } from '@nocobase/server';
import { createWriteStream } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { IncomingMessage } from 'node:http';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { inspectUpload } from '@log-company/plugin-file-storage';
import { documentTransfer, temporarySpace } from '../../../infrastructure/storage/documentTransfer';
import { DocumentDrive, type DriveEntry, type DriveFile } from '../../../application/DocumentDrive';
import type { DocumentActor } from '../../../application/ports/ProcessDocumentsRepository';
import type { UploadedDocumentFile } from '../../../application/UploadProcessDocuments';
import type { ProcessDocumentsActions } from '../ProcessDocumentsController';
import { DavError, drivePath, locate } from './DrivePath';
import { etag, propfind } from './Properties';
import { proppatch } from './PropertyUpdate';
import { WebDavLocks } from './WebDavLocks';

const methods = ['OPTIONS', 'PROPFIND', 'PROPPATCH', 'HEAD', 'GET', 'MKCOL', 'PUT', 'DELETE', 'MOVE', 'LOCK', 'UNLOCK'];
type Target = Awaited<ReturnType<typeof locate>>;
type Operations = Pick<ProcessDocumentsActions, 'uploadFiles' | 'deleteFile' | 'deleteFolder' | 'renameEntry'>;

function credentials(header: string) {
  const match = /^Basic ([a-z0-9+/]+=*)$/i.exec(header);
  if (!match) return;
  const decoded = Buffer.from(match[1], 'base64').toString('utf8');
  return /^(?:[^:\\]+\\)?crm:([a-z0-9_-]+\.[a-z0-9_-]+\.[a-z0-9_-]+)$/i.exec(decoded)?.[1];
}

function checkConditions(ctx: Context, entry?: DriveEntry) {
  const tag = entry?.kind === 'file' ? etag(entry) : undefined;
  const matches = (value: string) =>
    value === '*' ? !!entry : !!tag && value.split(',').some((item) => item.trim() === tag);
  if (ctx.get('if-match') && !matches(ctx.get('if-match'))) throw new DavError(412);
  if (matches(ctx.get('if-none-match'))) throw new DavError(412);
}

async function* byteRange(stream: Readable, start: number, end: number) {
  let offset = 0;
  for await (const chunk of stream) {
    const bytes = Buffer.from(chunk);
    if (offset + bytes.length > start) yield bytes.subarray(Math.max(0, start - offset), end - offset + 1);
    offset += bytes.length;
    if (offset > end) break;
  }
}

async function download(ctx: Context, file: DriveFile, head: boolean) {
  ctx.type = 'application/octet-stream';
  ctx.set('X-Content-Type-Options', 'nosniff');
  ctx.set('ETag', etag(file));
  const modified = file.fileProperties?.modified ?? file.modified;
  if (modified) ctx.lastModified = new Date(modified);
  if (file.size !== undefined) ctx.length = file.size;
  if (ctx.get('if-none-match') === etag(file) || ctx.get('if-none-match') === '*') {
    ctx.status = 304;
    return;
  }
  checkConditions(ctx, file);
  ctx.status = 200;
  if (head) return;
  const { content, size = file.size } = await file.open();
  if (size !== undefined) ctx.length = size;
  const range = ctx.get('range');
  if (size !== undefined) ctx.set('Accept-Ranges', 'bytes');
  if (
    !range ||
    size === undefined ||
    !(content instanceof Readable) ||
    (ctx.get('if-range') && ctx.get('if-range') !== etag(file))
  ) {
    ctx.body = content;
    return;
  }
  const match = /^bytes=(\d*)-(\d*)$/.exec(range);
  const start = match?.[1] ? Number(match[1]) : Math.max(0, size - Number(match?.[2]));
  const end = match?.[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  if (!match || start > end || !Number.isSafeInteger(start)) {
    content.destroy();
    ctx.set('Content-Range', 'bytes */' + size);
    throw new DavError(416);
  }
  ctx.status = 206;
  ctx.set('Content-Range', 'bytes ' + start + '-' + end + '/' + size);
  ctx.length = end - start + 1;
  ctx.body = Readable.from(byteRange(content, start, end));
}

async function receive(ctx: Context, name: string, save: (file: UploadedDocumentFile) => Promise<void>) {
  const maximum = await temporarySpace();
  if (ctx.get('content-range') || ctx.get('content-encoding')) throw new DavError(415);
  if (ctx.request.length > maximum) throw new DavError(413);
  const temporary = await mkdtemp(join(tmpdir(), 'crm-webdav-'));
  const path = join(temporary, 'upload');
  let size = 0;
  async function* chunks() {
    for await (const chunk of ctx.req) {
      size += chunk.length;
      if (size > maximum) throw new DavError(413);
      yield chunk;
    }
  }
  try {
    await pipeline(chunks(), createWriteStream(path, { flags: 'wx', mode: 0o600 }));
    if (!ctx.req.complete || (ctx.request.length != null && size !== ctx.request.length)) throw new DavError(400);
    const mimeType = await inspectUpload({ path, originalName: name, size }, documentTransfer);
    await save({ path, originalName: name, size, mimeType });
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}

export class WebDavController {
  private readonly requests = new WeakMap<IncomingMessage, { method: string; path: string }>();
  private readonly locks = new WebDavLocks();

  constructor(
    private readonly actions: Operations,
    private readonly drive: (actor: DocumentActor) => DocumentDrive,
  ) {}

  // The dedicated HTTPS listener forwards the original WebDAV verb and escaped URI.
  // Normal NocoBase authentication and role selection run before the resource action.
  register(plugin: Plugin) {
    const prefix = (plugin.app.resourceManager.options.prefix ?? '/api').replace(/\/$/, '');
    plugin.app.use(
      async (ctx, next) => {
        if (ctx.path !== prefix + '/processDocuments:webdav') return next();
        const method = ctx.get('x-crm-dav-method');
        const path = ctx.get('x-crm-dav-path');
        if (!path || ctx.querystring || ctx.method !== (method === 'HEAD' ? 'HEAD' : 'POST')) {
          ctx.status = 404;
          return;
        }
        ctx.set('DAV', '1');
        ctx.set('MS-Author-Via', 'DAV');
        ctx.set('Allow', methods.join(', '));
        ctx.set('Cache-Control', 'private, no-store');
        if (method === 'OPTIONS') {
          ctx.status = 200;
          ctx.body = Buffer.alloc(0);
          return;
        }
        if (!methods.includes(method)) {
          ctx.status = 405;
          return;
        }
        const challenge = () => {
          ctx.set('WWW-Authenticate', 'Basic realm="CRM"');
          ctx.status = 401;
        };
        const token = credentials(ctx.get('authorization'));
        if (!token) return challenge();
        ctx.req.headers.authorization = 'Bearer ' + token;
        ctx.req.headers['content-type'] = 'application/octet-stream';
        this.requests.set(ctx.req, { method, path });
        try {
          await next();
          if (ctx.status === 401) challenge();
        } catch (error) {
          if (error instanceof Error && 'status' in error && error.status === 401) return challenge();
          throw error;
        }
      },
      { tag: 'log-company-webdav', before: ['bodyParser', 'dataSource'] },
    );
  }

  async serve(ctx: Context, actor: DocumentActor, next: Next) {
    const request = this.requests.get(ctx.req);
    if (!request || !actor.userId) ctx.throw(403);
    ctx.withoutDataWrapping = true;
    try {
      const parts = drivePath(request.path);
      const target = await locate(this.drive(actor).root(), parts);
      const { entry, path } = target;
      const method = request.method;
      if (method === 'PROPFIND') {
        if (!entry) throw new DavError(404);
        this.locks.check(ctx, actor.userId, path, entry);
        await propfind(ctx, entry, path, this.locks);
      } else if (method === 'GET' || method === 'HEAD') {
        if (!entry) throw new DavError(404);
        if (entry.kind === 'folder') throw new DavError(405);
        this.locks.check(ctx, actor.userId, path, entry);
        await download(ctx, entry, method === 'HEAD');
      } else {
        checkConditions(ctx, entry);
        await this.locks.change(ctx, method, actor.userId, path, entry, async () => {
          if (method === 'PUT' || method === 'MKCOL') await this.create(ctx, method, target, actor);
          else if (method === 'PROPPATCH') {
            if (!entry) throw new DavError(404);
            if (entry.kind !== 'file' || !entry.replace) throw new DavError(403);
            const previous = entry.replace;
            await proppatch(ctx, entry, path, (changes) =>
              this.actions.uploadFiles.updateSharedProperties(previous, changes, actor),
            );
          } else if (method === 'DELETE') await this.remove(ctx, entry, actor);
          else if (method === 'MOVE') await this.rename(ctx, target, actor);
          else throw new DavError(405);
        });
      }
    } catch (error) {
      ctx.remove('Content-Length');
      if (!(error instanceof DavError)) throw error;
      ctx.status = error.status;
      ctx.body = Buffer.alloc(0);
    }
    await next();
  }

  private async create(ctx: Context, method: 'PUT' | 'MKCOL', target: Target, actor: DocumentActor) {
    const { entry, parent, path } = target;
    if (entry && method === 'MKCOL') throw new DavError(405);
    if (entry?.kind === 'folder' || !parent) throw new DavError(403);
    const name = path[path.length - 1];
    if (name.startsWith('.') || name.startsWith('~$')) throw new DavError(403);
    const { pendingFolders, ...scope } = parent;
    const relative = [...pendingFolders, name].join('/');
    const destination = { ...scope, draftToken: null, actor, exactNames: true };
    if (method === 'MKCOL') {
      if (ctx.request.length > 0) throw new DavError(415);
      await this.actions.uploadFiles.execute({ ...destination, files: [], emptyFolders: [relative] });
    } else if (entry) {
      const previous = entry.replace;
      if (!previous || previous.title !== name) throw new DavError(403);
      await receive(ctx, name, (file) => this.actions.uploadFiles.replaceShared(previous, file, actor));
    } else {
      await receive(ctx, name, async (file) => {
        await this.actions.uploadFiles.execute({ ...destination, files: [{ ...file, originalName: relative }] });
      });
    }
    ctx.status = entry ? 204 : 201;
  }

  private async remove(ctx: Context, entry: DriveEntry | undefined, actor: DocumentActor) {
    if (!entry) throw new DavError(404);
    if (!entry.change?.canDelete) throw new DavError(403);
    const id = entry.change.id;
    if (entry.kind === 'file') await this.actions.deleteFile.execute({ documentId: id, draftToken: null, actor });
    else await this.actions.deleteFolder.execute({ folderId: id, draftToken: null, actor });
    ctx.status = 204;
  }

  private async rename(ctx: Context, { entry, path, siblings }: Target, actor: DocumentActor) {
    if (!entry) throw new DavError(404);
    if (!entry.change?.canRename) throw new DavError(403);
    const destination = ctx.get('destination');
    const remote = /^https:\/\/([^/]+)(\/.*)$/i.exec(destination);
    if (remote && remote[1].toLowerCase() !== ctx.get('x-crm-dav-host').toLowerCase()) throw new DavError(403);
    const parts = drivePath(remote ? remote[2] : destination);
    let title = parts.pop() ?? '';
    if (!title || parts.join('/').toLowerCase() !== path.slice(0, -1).join('/').toLowerCase()) throw new DavError(409);
    if (title.startsWith('.') || title.startsWith('~$')) throw new DavError(403);
    if (siblings.some((row) => row.entry !== entry && row.name.toLowerCase() === title.toLowerCase()))
      throw new DavError(412);
    if (entry.kind === 'file') {
      const dot = entry.title.lastIndexOf('.');
      const extension = dot > 0 ? entry.title.slice(dot) : '';
      if (!title.endsWith(extension)) throw new DavError(409);
      if (extension) title = title.slice(0, -extension.length);
    }
    await this.actions.renameEntry.execute({ kind: entry.kind, id: entry.change.id, title, draftToken: null, actor });
    ctx.status = 201;
  }
}
