/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Context, Next } from '@nocobase/actions';
import { FileStorageError, InvalidUploadError, fileResponseHeaders } from '@log-company/plugin-file-storage';
import type { DocumentActor } from '../../application/ports/ProcessDocumentsRepository';
import { ProcessDocumentsError, type ProcessDocumentsErrorCode } from '../../domain/documents/DocumentErrors';
import { parseIdentifier } from '../../domain/documents/DocumentScope';
import { documentRoles } from '../documentRoles';

export function documentActor(context: Context): DocumentActor {
  const roles = documentRoles(context.state);
  return {
    userId: parseIdentifier(context.state?.currentUser?.id ?? context.state?.currentUserId ?? context.state?.user?.id),
    isRoot: roles.includes('root'),
    roles,
    authorizationContext: context,
  };
}

export function documentAction(run: (context: Context, actor: DocumentActor) => Promise<void>) {
  return (context: Context, next: Next) =>
    withDocumentActor(context, async (actor) => {
      await run(context, actor);
      await next();
    });
}

export function documentPostAction(run: (context: Context, actor: DocumentActor) => Promise<void>) {
  return documentAction((context, actor) => {
    if (context.method !== 'POST') context.throw(405);
    return run(context, actor);
  });
}

export async function withDocumentActor(
  context: Context,
  work: (actor: DocumentActor) => Promise<void>,
): Promise<void> {
  const actor = documentActor(context);
  if (!actor.userId) context.throw(401, 'Войдите в систему.');
  try {
    await work(actor);
  } catch (error) {
    if (error instanceof InvalidUploadError) context.throw(400, error.message);
    if (error instanceof FileStorageError) {
      context.throw(error.code === 'not-found' ? 404 : error.code === 'conflict' ? 409 : 503, error.message);
    }
    if (error instanceof ProcessDocumentsError) {
      context.throw(statusFor(error.code), error.message);
    }
    if (error instanceof Error && 'code' in error && String(error.code).startsWith('LIMIT_')) {
      context.throw(413, 'Превышен лимит размера или количества файлов.');
    }
    throw error;
  }
}

function statusFor(code: ProcessDocumentsErrorCode): number {
  if (code === 'DOCUMENT_NAME_CONFLICT' || code === 'DOCUMENT_ACCESS_CONFLICT') return 409;
  if (code === 'ATTACHMENT_IN_USE' || code === 'ATTACHMENT_STORAGE_UNSUPPORTED') return 409;
  if (code === 'ATTACHMENT_STORAGE_FAILED' || code === 'DOCUMENT_SHARE_UNAVAILABLE') return 503;
  if (code === 'DOCUMENT_SHARE_ACCESS_DENIED') return 403;
  if (code === 'DOCUMENT_ACCESS_DENIED' || code === 'SHIPMENT_ACCESS_DENIED' || code === 'DRAFT_ACCESS_DENIED') {
    return 403;
  }
  if (
    code === 'OWNER_NOT_FOUND' ||
    code === 'SHIPMENT_NOT_FOUND' ||
    code === 'FOLDER_NOT_FOUND' ||
    code === 'DOCUMENT_NOT_FOUND'
  ) {
    return 404;
  }
  return 400;
}

export function sendDocumentFile(context: Context, file: { filename: string; content: unknown }, size?: number) {
  const headers = fileResponseHeaders({ fileName: file.filename, mimeType: 'application/octet-stream', size });
  for (const [name, value] of Object.entries(headers)) context.set(name, value);
  context.body = file.content;
}
