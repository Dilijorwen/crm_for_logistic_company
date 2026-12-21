/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { Readable } from 'node:stream';
import type { Context } from '@nocobase/actions';
import { fileResponseHeaders } from '@log-company/plugin-file-storage';
import type { ArchiveTarget } from '../../../contracts/documentArchive';
import type { DocumentActor } from '../../application/ports/ProcessDocumentsRepository';
import type { PreviewDocument, PreviewSource } from '../../application/PreviewDocument';
import type { DocumentDrive } from '../../application/DocumentDrive';
import { documentZip } from '../../infrastructure/storage/documentZip';
import { ReadDocumentArchive } from '../../application/ReadDocumentArchive';
import { ProcessDocumentsError } from '../../domain/documents/DocumentErrors';
import type { DocumentArchiveTickets } from './DocumentArchiveTickets';
import type { ArchiveReviews } from './ArchiveReviews';
import { archivePlan, archiveSelection, archiveTarget } from './documentArchive';
import { documentPostAction, sendDocumentFile } from './documentHttp';
import { actionValues, catalogIdentifier, draftToken } from './documentInput';

export function documentArchiveActions(
  createDrive: (actor: DocumentActor) => DocumentDrive,
  preview: PreviewDocument,
  tickets: DocumentArchiveTickets,
  reviews: ArchiveReviews,
) {
  async function readArchive(context: Context, actor: DocumentActor, target: ArchiveTarget) {
    const drive = createDrive(actor);
    const controller = new AbortController();
    const abort = () => controller.abort();
    context.res?.once('close', abort);
    try {
      return await new ReadDocumentArchive(drive, controller.signal).execute(target);
    } finally {
      context.res?.off('close', abort);
    }
  }

  return {
    archiveContents: documentPostAction(async (context, actor) => {
      const target = archiveTarget(actionValues(context));
      const cached = reviews.find(actor, target);
      const root = cached ?? archivePlan.snapshot(await readArchive(context, actor, target));
      const page = archivePlan.page(root, target.offset);
      const snapshot = cached
        ? target.snapshot
        : (page.root.totals?.available ?? 0) > 0 && !target.snapshot
          ? reviews.save(actor, target.path, root)
          : undefined;
      context.set('Cache-Control', 'private, no-store');
      context.body = { ...page, snapshot };
    }),

    prepareArchive: documentPostAction(async (context, actor) => {
      const selection = archiveSelection(actionValues(context));
      context.set('Cache-Control', 'private, no-store');
      context.body = tickets.issue(context, actor, selection);
    }),

    prepareDownload: documentPostAction(async (context, actor) => {
      const values = actionValues(context);
      const { source, collection } = values;
      let selection: PreviewSource;
      if (source === 'document') {
        selection = { documentId: catalogIdentifier(values.documentId), draftToken: draftToken(values) };
      } else if (source === 'permit' || source === 'contract') {
        selection = {
          collection: source === 'contract' ? 'contracts' : 'permit_documents',
          companyId: catalogIdentifier(values.companyId),
          recordId: catalogIdentifier(source === 'contract' ? values.contractId : values.permitId),
          attachmentId: catalogIdentifier(values.attachmentId),
        };
      } else if (
        source === 'attachment' &&
        (!values.field || values.field === 'documents') &&
        (collection === 'our_companies' || collection === 'contracts' || collection === 'permit_documents')
      ) {
        selection = {
          collection,
          recordId: catalogIdentifier(values.recordId),
          attachmentId: catalogIdentifier(values.attachmentId),
        };
      } else throw new ProcessDocumentsError('INVALID_DOCUMENT_SCOPE', 'Укажите источник файла.');
      context.set('Cache-Control', 'private, no-store');
      context.body = tickets.issue(context, actor, selection);
    }),

    downloadStatus: documentPostAction(async (context, actor) => {
      context.set('Cache-Control', 'private, no-store');
      context.body = tickets.status(context, actor, actionValues(context).ticket);
    }),

    downloadArchive: documentPostAction(async (context, actor) => {
      const transfer = tickets.take(context, actor);
      const values = transfer?.selection ?? archiveSelection(actionValues(context));
      context.withoutDataWrapping = true;
      context.set('X-Accel-Buffering', 'no');
      const progress = transfer?.progress;
      if ('path' in values) {
        const review = reviews.find(actor, values, true);
        const root = await readArchive(context, actor, values);
        const plan = review
          ? archivePlan.reconcile(root, review, values.selected, values.excluded ?? [], values.rootId)
          : { ...archivePlan.select(root, values.selected, values.excluded, values.rootId), skipped: 0 };
        if (progress) progress.skipped = plan.skipped;
        const headers = fileResponseHeaders({ fileName: plan.filename, mimeType: 'application/zip' });
        for (const [name, value] of Object.entries(headers)) context.set(name, value);
        const request = new AbortController();
        const archive = documentZip(
          plan.entries,
          request.signal,
          progress
            ? () => {
                progress.skipped++;
              }
            : undefined,
        );
        const cancel = () => request.abort();
        context.res?.once('close', cancel);
        archive.once('close', () => context.res?.off('close', cancel));
        context.body = archive;
      } else {
        const file = await preview.open(values, actor, 'download');
        sendDocumentFile(context, file, 'size' in file && typeof file.size === 'number' ? file.size : undefined);
      }
      if (context.body instanceof Readable) {
        context.body.once('error', () => {
          if (progress) {
            progress.status = 'failed';
            progress.message = 'Передача файла прервана. Повторите скачивание.';
          }
          if (context.res?.headersSent && !context.res.writableEnded) context.res.destroy();
        });
        if (context.res?.destroyed) context.body.destroy();
      }
    }),
  };
}
