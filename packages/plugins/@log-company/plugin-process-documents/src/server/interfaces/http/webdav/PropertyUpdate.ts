/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Context } from '@nocobase/actions';
import { SaxesParser } from 'saxes';
import type { DriveFile } from '../../../application/DocumentDrive';
import type { DocumentFilePropertyChanges } from '../../../application/ports/ProcessDocumentsRepository';
import { DavError, href } from './DrivePath';
import { microsoft, propertyStatus, xml } from './Properties';
import { readXmlBody } from './XmlBody';

const fields = new Map<string, keyof DocumentFilePropertyChanges>([
  ['Win32CreationTime', 'created'],
  ['Win32LastAccessTime', 'accessed'],
  ['Win32LastModifiedTime', 'modified'],
  ['Win32FileAttributes', 'attributes'],
]);

function invalid(): never {
  throw new DavError(400);
}

function dateValue(text: string) {
  const date = new Date(text);
  if (!Number.isFinite(date.getTime())) invalid();
  if (date.toUTCString() !== text && date.toISOString() !== text.replace(/(\d\d:\d\d:\d\d)Z$/, '$1.000Z')) invalid();
  return date.toISOString();
}

function fileAttributes(text: string) {
  if (!/^(?:0x)?[0-9a-f]{1,8}$/i.test(text)) invalid();
  const value = Number.parseInt(text, 16);
  // A property update cannot turn a document into a directory or a reparse point.
  if (value & (0x10 | 0x400)) invalid();
  return value;
}

function parseUpdate(body: string) {
  const changes: DocumentFilePropertyChanges = {};
  const parser = new SaxesParser({ xmlns: true });
  const stack: string[] = [];
  let value = '';
  let accepted = '';
  let denied = '';
  let children = 0;
  let count = 0;
  const text = (part: string) => {
    if (stack.length === 4) value += part;
    else if (part.trim()) invalid();
  };
  parser.on('doctype', invalid);
  parser.on('error', invalid);
  parser.on('text', text);
  parser.on('cdata', text);
  parser.on('opentag', ({ local, uri }) => {
    const depth = stack.length;
    if (depth < 3 && uri !== 'DAV:') invalid();
    if (depth === 0 && local !== 'propertyupdate') invalid();
    if (depth === 1 && local !== 'set' && local !== 'remove') invalid();
    if (depth === 2 && (local !== 'prop' || children)) invalid();
    if (depth === 3) {
      if (++count > 32 || local.length > 128 || uri.length > 256) invalid();
      value = '';
    }
    if (depth > 3) invalid();
    children = 0;
    stack.push(local);
  });
  parser.on('closetag', ({ local, uri }) => {
    if (stack.length < 4 && !children) invalid();
    stack.pop();
    children++;
    if (stack.length !== 3) return;
    const tag = '<' + local + ' xmlns="' + xml(uri) + '"/>';
    const key = uri === microsoft && fields.get(local);
    if (!key) {
      denied += tag;
      return;
    }
    const remove = stack[1] === 'remove';
    const raw = value.trim();
    if (key in changes || (remove && raw)) invalid();
    if (key === 'attributes') changes.attributes = remove ? null : fileAttributes(raw);
    else changes[key] = remove ? null : dateValue(raw);
    accepted += tag;
  });
  parser.write(body).close();
  return { changes, accepted, denied };
}

export async function proppatch(
  ctx: Context,
  file: DriveFile,
  path: string[],
  save: (changes: DocumentFilePropertyChanges) => Promise<void>,
) {
  if (ctx.get('content-encoding')) throw new DavError(415);
  const { changes, accepted, denied } = parseUpdate(await readXmlBody(ctx));
  // A PROPPATCH is atomic, even if the request contains both supported and protected properties.
  if (!denied) await save(changes);
  ctx.status = 207;
  ctx.type = 'application/xml; charset=utf-8';
  ctx.body =
    '<?xml version="1.0" encoding="utf-8"?><D:multistatus xmlns:D="DAV:"><D:response><D:href>' +
    xml(href(path, file)) +
    '</D:href>' +
    propertyStatus(accepted, denied ? '424 Failed Dependency' : '200 OK') +
    propertyStatus(denied, '403 Forbidden') +
    '</D:response></D:multistatus>';
}
