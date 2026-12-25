/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import type { Context, Next } from '@nocobase/actions';
import type { Plugin } from '@nocobase/server';
import { koaMulter as multer } from '@nocobase/utils';
import { processDocumentUpload } from '@log-company/plugin-file-storage';
import { isDocumentDeletionVersion, type DocumentsListResponse } from '../../../contracts/processDocuments';
import type { PreviewSource } from '../../application/PreviewDocument';
import type { DocumentSectionAccess } from '../../application/DocumentSectionAccess';
import type { NocoBaseProcessDocumentAccess } from '../../infrastructure/nocobase/NocoBaseProcessDocumentAccess';
import { catalogAccessRevision } from '../../infrastructure/nocobase/catalogAccessRevision';
import type { ApplicationLogger } from '../../application/ports/DocumentStorage';
import type {
  DocumentActor,
  DocumentFolderRecord,
  ProcessDocumentRecord,
} from '../../application/ports/ProcessDocumentsRepository';
import { documentSectionRulesCollection } from '../../collections/processDocumentSectionRules';
import { ProcessDocumentsError } from '../../domain/documents/DocumentErrors';
import { normalizeNullableIdentifier } from '../../domain/documents/DocumentScope';
import { documentTransfer, temporarySpace } from '../../infrastructure/storage/documentTransfer';
import { documentUploadFieldBytes, parseUploadedEmptyFolders } from './UploadedDocumentName';
import { inspectDocumentUploads, verifyProcessUpload, type UploadedFile } from './documentUploads';
import { filterNativeAttachments, nativeAttachmentSection, restrictAttachmentList } from './filterNativeAttachments';
import { DocumentDrive } from '../../application/DocumentDrive';
import { DocumentArchiveTickets } from './DocumentArchiveTickets';
import { ArchiveReviews } from './ArchiveReviews';
import { WebDavController } from './webdav/WebDavController';
import { documentAction, documentActor, documentPostAction, sendDocumentFile, withDocumentActor } from './documentHttp';
import {
  asRecord,
  actionValues,
  ownerId,
  documentOwner,
  draftToken,
  catalogIdentifier,
  requiredIdentifier,
  fileTarget,
  folderTarget,
} from './documentInput';
import { documentAccessActions } from './documentAccessActions';
import { documentCatalogActions } from './documentCatalogActions';
import { documentArchiveActions } from './documentArchiveActions';
import type { ProcessDocumentsActions } from './ProcessDocumentsActions';

export type { ProcessDocumentsActions } from './ProcessDocumentsActions';

function deletionVersion(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (!isDocumentDeletionVersion(value)) {
    throw new ProcessDocumentsError('INVALID_DOCUMENT_SCOPE', 'Некорректная версия удаляемого документа.');
  }
  return value;
}

const RESOURCE = 'processDocuments';
type UploadContext = Context & { files?: UploadedFile[] };

export class ProcessDocumentsController {
  private readonly reviews = new ArchiveReviews();
  private readonly upload = multer({
    dest: path.join(os.tmpdir(), 'process-documents-upload'),
    preservePath: true,
    limits: {
      files: processDocumentUpload.maxFiles,
      fileSize: documentTransfer.maxFileBytes,
      fields: 9,
      fieldSize: documentUploadFieldBytes,
    },
  }).array('files');

  constructor(
    private readonly plugin: Plugin,
    private readonly actions: ProcessDocumentsActions,
    private readonly logger: ApplicationLogger,
    private readonly access: NocoBaseProcessDocumentAccess,
    private readonly sectionAccess: DocumentSectionAccess,
    private readonly archiveTickets = new DocumentArchiveTickets(),
  ) {}

  register(enableWebDav = false): void {
    const drive = enableWebDav && new WebDavController(this.actions, (actor) => this.createDrive(actor, 'browse'));
    if (drive) drive.register(this.plugin);
    const actions = {
      ...(drive && {
        webdav: (ctx: Context, next: Next) => withDocumentActor(ctx, (actor) => drive.serve(ctx, actor, next)),
      }),
      list: this.list,
      checkIntegrity: this.checkIntegrity,
      documentEvents: this.documentEvents,
      forgetMissing: this.forgetMissing,
      restoreMissing: this.restoreMissing,
      ...documentCatalogActions(this.actions),
      ...documentArchiveActions(
        (actor) => this.createDrive(actor, 'archive'),
        this.actions.preview,
        this.archiveTickets,
        this.reviews,
      ),
      createFolder: this.createFolder,
      uploadFiles: this.uploadFiles,
      download: this.download,
      preview: this.preview,
      deleteFile: this.deleteFile,
      deleteAttachment: this.deleteAttachment,
      folderDeleteSummary: this.folderDeleteSummary,
      deleteFolder: this.deleteFolder,
      ...documentAccessActions(
        this.actions,
        this.access,
        this.sectionAccess,
        () => this.reviews.clear(),
        (actor) => catalogAccessRevision(this.plugin.db, actor),
      ),
      renameEntry: this.renameEntry,
    };
    const actionNames = Object.keys(actions);
    this.plugin.app.resourceManager.define({ name: RESOURCE, actions });
    for (const action of actionNames) {
      this.plugin.app.acl.allow(RESOURCE, action, 'loggedIn');
    }
    this.plugin.app.resourceManager.use(
      async (context, next) => {
        const resource = context.action?.resourceName;
        const name = resource?.split('.').pop();
        const actor = documentActor(context as Context);
        const action = context.action?.actionName;
        if (
          ['process_documents', 'process_document_folders', documentSectionRulesCollection].includes(name || '') &&
          !actor.isRoot
        ) {
          context.throw(403, 'Откройте документы через файловый менеджер.');
        }
        const section = nativeAttachmentSection(resource);
        let metadataOnly = false;
        if (section && resource?.endsWith('.documents') && action) {
          const operation = ['list', 'get'].includes(action)
            ? 'read'
            : ['remove', 'destroy'].includes(action)
              ? 'delete'
              : 'write';
          await withDocumentActor(context as Context, async () => {
            const id = ownerId(context.action?.sourceId);
            if (!id) throw new ProcessDocumentsError('INVALID_DOCUMENT_SCOPE', 'Укажите карточку документа.');
            if (operation === 'read') {
              await this.access.assertAttachmentRead(section, id, actor);
              metadataOnly = !(await this.access.attachmentDownloadAllowed(section, id, actor));
            } else await this.access.assertAttachmentSection(section, id, operation, actor);
          });
        }
        await next();
        if (metadataOnly) context.body = restrictAttachmentList(context.body);
        if (
          section &&
          resource &&
          !resource.includes('.') &&
          !actor.isRoot &&
          (action === 'get' || action === 'list' || action === 'create' || action === 'update')
        ) {
          await filterNativeAttachments(context.body, async (id) => {
            if (!actor.userId) throw new ProcessDocumentsError('DOCUMENT_ACCESS_DENIED', 'Войдите в систему.');
            await this.access.assertAttachmentRead(section, id, actor);
            return this.access.attachmentDownloadAllowed(section, id, actor);
          });
        }
      },
      { tag: 'process-document-private-records', after: 'acl' },
    );
  }

  private createDrive(actor: DocumentActor, purpose: 'archive' | 'browse') {
    const { list } = this.actions;
    return new DocumentDrive(
      purpose === 'archive'
        ? {
            ...this.actions,
            list: {
              execute: (input, partial) => list.execute(input, partial, 'archive'),
              assertCargoParent: list.assertCargoParent?.bind(list),
            },
          }
        : this.actions,
      (id, user) => this.access.sectionPermissions(id, user),
      actor,
      (id, user) => this.access.cargoOrders(id, user),
    );
  }

  private readonly list = documentAction(async (context, actor) => {
    const values = actionValues(context);
    const result = await this.actions.list.execute(
      {
        ...documentOwner(values),
        draftToken: draftToken(values),
        folderId: normalizeNullableIdentifier(values.folderId),
        actor,
      },
      true,
      'crm',
    );
    const body: DocumentsListResponse = {
      ...result,
      currentFolder: result.currentFolder
        ? {
            ...this.serializeFolder(result.currentFolder, result.permissions.canManageAccess),
            canRename: result.currentFolder.canRename,
          }
        : null,
      folders: result.folders.map((folder) => ({
        ...this.serializeFolder(folder, result.permissions.canManageAccess),
        file_size: folder.file_size,
        canWrite: folder.canWrite,
        canRename: folder.canRename,
        canDelete: folder.canDelete,
      })),
      files: result.files.map((document) => ({
        ...this.serializeDocument(document),
        canDownload: result.permissions.canDownload,
      })),
    };
    context.body = body;
  });

  private readonly createFolder = documentAction(async (context, actor) => {
    const values = actionValues(context);
    const folder = await this.actions.createFolder.execute({
      ...documentOwner(values),
      draftToken: draftToken(values),
      parentFolderId: normalizeNullableIdentifier(values.parentFolderId ?? values.parent_folder_id),
      title: String(values.title || ''),
      actor,
    });
    context.body = this.serializeFolder(folder);
  });

  private readonly renameEntry = documentPostAction(async (context, actor) => {
    const { kind, id, title, ...values } = actionValues(context);
    if ((kind !== 'folder' && kind !== 'file') || typeof title !== 'string') {
      throw new ProcessDocumentsError('INVALID_DOCUMENT_NAME', 'Укажите файл или папку и новое имя.');
    }
    await this.actions.renameEntry.execute({
      kind,
      id: requiredIdentifier(id, kind === 'folder' ? 'FOLDER_NOT_FOUND' : 'DOCUMENT_NOT_FOUND', 'Запись не найдена.'),
      title,
      draftToken: draftToken(values),
      actor,
    });
    context.body = { success: true };
  });

  private readonly checkIntegrity = documentPostAction(async (context, actor) => {
    this.actions.integrity.assertAdmin(actor);
    const { after, documentId } = actionValues(context);
    if (after != null && documentId != null) context.throw(400, 'Выберите один режим проверки.');
    context.body = await this.actions.integrity.scan(
      actor,
      after == null ? undefined : catalogIdentifier(after),
      documentId == null ? undefined : catalogIdentifier(documentId),
    );
  });

  private readonly documentEvents = documentPostAction(async (context, actor) => {
    this.actions.integrity.assertAdmin(actor);
    const { before } = actionValues(context);
    context.body = await this.actions.integrity.history(actor, before == null ? undefined : catalogIdentifier(before));
  });

  private repairTarget(context: Context) {
    const { documentId, version } = asRecord(context.request.body);
    if (typeof version !== 'string' || !/^[0-9a-f]{64}$/.test(version)) {
      throw new ProcessDocumentsError('INVALID_DOCUMENT_SCOPE', 'Повторите проверку файла.');
    }
    return { id: catalogIdentifier(documentId), version };
  }

  private readonly forgetMissing = documentPostAction(async (context, actor) => {
    this.actions.integrity.assertAdmin(actor);
    const { id, version } = this.repairTarget(context);
    if (asRecord(context.request.body).confirm !== true) context.throw(400, 'Подтвердите удаление записи.');
    await this.actions.integrity.repair(actor, id, version, { kind: 'forget' });
    context.body = true;
  });

  private async withUpload(
    context: UploadContext,
    next: Next,
    message: string,
    work: (files: UploadedFile[]) => Promise<void>,
  ) {
    if (context.request.length == null || context.request.length > (await temporarySpace())) {
      context.throw(413, message);
    }
    try {
      await this.upload(context, async () => undefined);
      await work(context.files ?? []);
      await next();
    } finally {
      await this.removeTemporaryFiles(context.files ?? []);
    }
  }

  private readonly restoreMissing = (context: UploadContext, next: Next) =>
    withDocumentActor(context, async (actor) => {
      if (context.method !== 'POST') context.throw(405);
      this.actions.integrity.assertAdmin(actor);
      await this.withUpload(context, next, 'Проверьте размер файла и свободное место на сервере.', async (files) => {
        const { id, version } = this.repairTarget(context);
        if (files.length !== 1) context.throw(400, 'Выберите один файл.');
        const [file] = await inspectDocumentUploads(files, asRecord(context.request.body).filePaths, documentTransfer);
        await this.actions.integrity.repair(actor, id, version, { kind: 'restore', file });
        context.body = true;
      });
    });

  private readonly uploadFiles = (context: UploadContext, next: Next) =>
    withDocumentActor(context, async (actor) => {
      await this.withUpload(context, next, 'Проверьте размер загрузки и свободное место на сервере.', async (files) => {
        const values = actionValues(context);
        const upload = await verifyProcessUpload(files, values);
        const result = await this.actions.uploadFiles.execute({
          ...documentOwner(values),
          draftToken: upload.draftToken,
          folderId: normalizeNullableIdentifier(values.folderId),
          files: upload.files,
          emptyFolders: parseUploadedEmptyFolders(values.emptyFolders),
          actor,
        });
        context.body = {
          folders: result.folders.map((folder) => this.serializeFolder(folder)),
          files: result.files.map((document) => this.serializeDocument(document)),
        };
      });
    });

  private readonly preview = documentAction(async (context, actor) => {
    const values = actionValues(context);
    const { collection } = values;
    let source: PreviewSource;
    if (collection === undefined) {
      source = { documentId: catalogIdentifier(values.documentId), draftToken: draftToken(values) };
    } else if (collection === 'contracts' || collection === 'permit_documents' || collection === 'our_companies') {
      source = {
        collection,
        recordId: catalogIdentifier(values.recordId),
        attachmentId: catalogIdentifier(values.attachmentId),
        ...(values.companyId != null && { companyId: catalogIdentifier(values.companyId) }),
      };
    } else throw new ProcessDocumentsError('INVALID_DOCUMENT_SCOPE', 'Неизвестный источник документа.');
    context.set('Cache-Control', 'private, no-store');
    context.body = await this.actions.preview.execute(source, actor);
  });

  private readonly download = documentAction(async (context, actor) => {
    const file = await this.actions.download.execute({ ...fileTarget(actionValues(context)), actor });
    sendDocumentFile(context, file, file.size);
  });

  private readonly deleteFile = documentAction(async (context, actor) => {
    const values = actionValues(context);
    await this.actions.deleteFile.execute({
      ...fileTarget(values),
      actor,
      deletionVersion: deletionVersion(values.deletionVersion),
    });
    context.body = true;
  });

  private readonly folderDeleteSummary = documentAction(async (context, actor) => {
    context.body = await this.actions.folderDeleteSummary.execute({ ...folderTarget(actionValues(context)), actor });
  });

  private readonly deleteFolder = documentAction(async (context, actor) => {
    const values = actionValues(context);
    await this.actions.deleteFolder.execute({
      ...folderTarget(values),
      actor,
      deletionVersion: deletionVersion(values.deletionVersion),
    });
    context.body = true;
  });

  private readonly deleteAttachment = documentPostAction(async (context, actor) => {
    const dataSource = context.get('x-data-source');
    if (dataSource && dataSource !== 'main') context.throw(400, 'Вложения доступны только в основном источнике.');
    const values = asRecord(context.request.body);
    const section = nativeAttachmentSection(`${values.collection}.${values.field}`);
    if (section) {
      const id = ownerId(values.recordId);
      if (!id) throw new ProcessDocumentsError('INVALID_DOCUMENT_SCOPE', 'Укажите карточку документа.');
      await this.access.assertAttachmentSection(section, id, 'delete', actor);
    }
    await this.actions.deleteAttachment.execute(values, actor);
    context.body = true;
  });

  private serializeFolder(folder: DocumentFolderRecord, canManageAccess = false) {
    return {
      id: folder.id,
      title: folder.title,
      shipment_id: folder.shipmentId,
      draft_token: folder.draftToken,
      parent_folder_id: folder.parentFolderId,
      createdById: folder.createdById,
      createdAt: folder.createdAt instanceof Date ? folder.createdAt.toISOString() : folder.createdAt,
      updatedAt: folder.updatedAt instanceof Date ? folder.updatedAt.toISOString() : folder.updatedAt,
      updatedByName: folder.updatedByName || '',
      type: 'folder',
      ...(canManageAccess ? { grants: folder.grants ?? null } : {}),
      author: folder.author || '',
    };
  }

  private serializeDocument(document: ProcessDocumentRecord) {
    return {
      id: document.id,
      deletionVersion: this.actions.deletionVersions.file(document),
      title: document.title,
      original_filename: document.originalFilename,
      shipment_id: document.shipmentId,
      draft_token: document.draftToken,
      folder_id: document.folderId,
      mime_type: document.mimeType,
      file_size: document.fileSize,
      createdById: document.createdById,
      createdAt: document.createdAt instanceof Date ? document.createdAt.toISOString() : document.createdAt,
      updatedAt: document.updatedAt instanceof Date ? document.updatedAt.toISOString() : document.updatedAt,
      updatedByName: document.updatedByName || '',
      type: 'file',
      author: document.author || '',
    };
  }

  private async removeTemporaryFiles(files: UploadedFile[]): Promise<void> {
    await Promise.all(
      files.map(async (file) => {
        try {
          await fs.unlink(file.path);
        } catch (error) {
          this.logger.warn('Не удалось удалить временный файл загрузки', { path: file.path, error: String(error) });
        }
      }),
    );
  }
}
