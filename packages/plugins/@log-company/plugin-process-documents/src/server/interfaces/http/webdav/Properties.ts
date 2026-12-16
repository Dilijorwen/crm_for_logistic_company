/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { createHash } from 'node:crypto';
import type { Context } from '@nocobase/actions';
import { SaxesParser } from 'saxes';
import type { DriveEntry, DriveFile } from '../../../application/DocumentDrive';
import { DavError, driveNames, href } from './DrivePath';
import { supportedLock, type WebDavLocks } from './WebDavLocks';

const dav = 'DAV:';
const microsoft = 'urn:schemas-microsoft-com:';
const xml = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function etag(entry: DriveFile) {
  const data = [entry.id, entry.title, entry.size, entry.modified];
  return '"' + createHash('sha256').update(JSON.stringify(data)).digest('hex') + '"';
}

type Property = { local: string; uri: string };
type Selection = { mode: 'allprop' | 'propname' | 'prop'; properties: Property[] };

async function selection(context: Context): Promise<Selection> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of context.req) {
    size += chunk.length;
    if (size > 65536) throw new DavError(413);
    chunks.push(chunk);
  }
  if (!size) return { mode: 'allprop', properties: [] };
  const parser = new SaxesParser({ xmlns: true });
  let depth = 0;
  let mode: Selection['mode'] | undefined;
  const properties: Property[] = [];
  parser.on('doctype', () => {
    throw new DavError(400);
  });
  parser.on('opentag', ({ local, uri }) => {
    depth++;
    if (depth === 1 && (local !== 'propfind' || uri !== dav)) throw new DavError(400);
    if (depth === 2) {
      if (mode || uri !== dav || (local !== 'prop' && local !== 'allprop' && local !== 'propname'))
        throw new DavError(400);
      mode = local;
    }
    if (local.length > 128 || uri.length > 256) throw new DavError(400);
    if (depth === 3 && mode === 'prop' && properties.length < 128) properties.push({ local, uri });
    else if (depth >= 3) throw new DavError(400);
  });
  parser.on('closetag', () => {
    depth--;
  });
  parser.on('error', () => {
    throw new DavError(400);
  });
  parser.write(Buffer.concat(chunks).toString('utf8')).close();
  if (!mode) throw new DavError(400);
  return { mode, properties };
}

function response(entry: DriveEntry, path: string[], request: Selection, locks: WebDavLocks) {
  const directory = entry.kind === 'folder';
  const fields = new Map([
    ['displayname', xml(path[path.length - 1] ?? entry.title)],
    ['resourcetype', directory ? '<D:collection/>' : ''],
    ['getcontenttype', directory ? 'httpd/unix-directory' : xml(entry.mimeType ?? 'application/octet-stream')],
    ['ishidden', '0'],
    ['iscollection', directory ? '1' : '0'],
  ]);
  if (entry.modified) {
    const date = new Date(entry.modified);
    fields.set('getlastmodified', date.toUTCString());
    fields.set('creationdate', date.toISOString());
  }
  if (entry.kind === 'file') {
    if (entry.size !== undefined) fields.set('getcontentlength', String(entry.size));
    fields.set('getetag', xml(etag(entry)));
    fields.set('supportedlock', entry.replace ? supportedLock : '');
    fields.set('lockdiscovery', locks.discovery(entry, path));
  }
  const attributes = directory ? '00000010' : entry.replace ? '00000020' : '00000021';
  const requested =
    request.mode === 'prop'
      ? request.properties
      : [
          ...Array.from(fields.keys(), (local) => ({ local, uri: dav })),
          { local: 'Win32FileAttributes', uri: microsoft },
        ];
  let present = '';
  let absent = '';
  for (const { local, uri } of requested) {
    const value =
      uri === dav ? fields.get(local) : uri === microsoft && local === 'Win32FileAttributes' ? attributes : undefined;
    const tag = uri === dav ? 'D:' + local : local;
    const namespace = uri === dav ? '' : ' xmlns="' + xml(uri) + '"';
    if (value === undefined) absent += '<' + tag + namespace + '/>';
    else present += '<' + tag + namespace + '>' + (request.mode === 'propname' ? '' : value) + '</' + tag + '>';
  }
  const status = (properties: string, code: string) =>
    properties
      ? '<D:propstat><D:prop>' + properties + '</D:prop><D:status>HTTP/1.1 ' + code + '</D:status></D:propstat>'
      : '';
  return (
    '<D:response><D:href>' +
    xml(href(path, entry)) +
    '</D:href>' +
    status(present, '200 OK') +
    status(absent, '404 Not Found') +
    '</D:response>'
  );
}

export async function propfind(context: Context, entry: DriveEntry, path: string[], locks: WebDavLocks) {
  const depth = context.get('depth') || '1';
  if (!['0', '1'].includes(depth)) throw new DavError(403);
  const request = await selection(context);
  const responses = [response(entry, path, request, locks)];
  if (depth === '1' && entry.kind === 'folder') {
    for (const child of driveNames((await entry.list()).entries)) {
      responses.push(response(child.entry, [...path, child.name], request, locks));
    }
  }
  context.status = 207;
  context.type = 'application/xml; charset=utf-8';
  context.body =
    '<?xml version="1.0" encoding="utf-8"?><D:multistatus xmlns:D="DAV:">' + responses.join('') + '</D:multistatus>';
}
