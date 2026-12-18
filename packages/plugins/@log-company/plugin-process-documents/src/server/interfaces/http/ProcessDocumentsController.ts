/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { PreviewDocument, PreviewSource } from '../../application/PreviewDocument';
import { documentRoles } from '../documentRoles';
import type { DocumentIntegrity } from '../../application/DocumentIntegrity';
import type { GetDocumentFolderConstraints } from '../../application/GetDocumentFolderConstraints';
import fs from 'fs/promises';
import { documentTransfer, temporarySpace } from '../../infrastructure/storage/documentTransfer';
import os from 'os';
import path from 'path';
import type { Context, Next } from '@nocobase/actions';
import type { Plugin } from '@nocobase/server';
import { koaMulter as multer } from '@nocobase/utils';
import {
  FileStorageError,
  InvalidUploadError,
  fileResponseHeaders,
  inspectUpload,
  processDocumentUpload,
  validateUploadBatch,
} from '@log-company/plugin-file-storage';
import type { SaveDocumentAccessChanges } from '../../application/SaveDocumentAccessChanges';
import type { ManageDocumentFolderPatterns } from '../../application/ManageDocumentFolderPatterns';
import type { ReadDocumentAccessJournal } from '../../application/ReadDocumentAccessJournal';
import { SetDocumentFolderAccess } from '../../application/SetDocumentFolderAccess';
import type { RenameProcessDocumentEntry } from '../../application/RenameProcessDocumentEntry';
import {
  documentRecordId,
  documentRights,
  documentSections,
  maxDocumentAccessChanges,
} from '../../../contracts/processDocuments';
import type { DocumentAccessChange, DocumentAccessRule, FolderAccess } from '../../../contracts/processDocuments';
import type { DocumentSectionAccess } from '../../application/DocumentSectionAccess';
import type { NocoBaseProcessDocumentAccess } from '../../infrastructure/nocobase/NocoBaseProcessDocumentAccess';
import { documentSectionRulesCollection } from '../../collections/processDocumentSectionRules';
import { AttachDraftDocumentsToProcess } from '../../application/AttachDraftDocumentsToProcess';
import { CreateProcessDocumentFolder } from '../../application/CreateProcessDocumentFolder';
import { DeleteProcessDocument } from '../../application/DeleteProcessDocument';
import { DeleteProcessDocumentFolder } from '../../application/DeleteProcessDocumentFolder';
import { DeleteRecordAttachment } from '../../application/DeleteRecordAttachment';
import { DownloadProcessDocument } from '../../application/DownloadProcessDocument';
import { GetProcessDocumentFolderDeleteSummary } from '../../application/GetProcessDocumentFolderDeleteSummary';
import { parseCatalogSearch, type SearchCatalogDocuments } from '../../application/SearchCatalogDocuments';
import { ListProcessDocuments } from '../../application/ListProcessDocuments';
import type { ReadCompanyFileCatalog } from '../../application/ReadCompanyFileCatalog';
import { parseCatalogList } from './parseCatalogList';
import type { ReadPermitCatalog } from '../../application/ReadPermitCatalog';
import { UploadProcessDocuments } from '../../application/UploadProcessDocuments';
import type { UploadedDocumentFile } from '../../application/UploadProcessDocuments';
import type { ApplicationLogger } from '../../application/ports/DocumentStorage';
import type {
  DocumentActor,
  DocumentFolderRecord,
  ProcessDocumentRecord,
} from '../../application/ports/ProcessDocumentsRepository';
import { ProcessDocumentsError } from '../../domain/documents/DocumentErrors';
import type { ProcessDocumentsErrorCode } from '../../domain/documents/DocumentErrors';
import { normalizeNullableIdentifier, parseDraftToken, parseIdentifier } from '../../domain/documents/DocumentScope';

import { isCompanyDocumentArea, PROCESS_DOCUMENTS_DRAFT_FIELD } from '../../../contracts/processDocuments';
import type { DocumentsListResponse } from '../../../contracts/processDocuments';

import { documentUploadFieldBytes, parseUploadedEmptyFolders, resolveUploadedFilePaths } from './UploadedDocumentName';
import { filterNativeAttachments, nativeAttachmentSection, restrictAttachmentList } from './filterNativeAttachments';
import { DocumentDrive } from '../../application/DocumentDrive';
import { ReadDocumentArchive } from '../../application/ReadDocumentArchive';
import { documentZip } from '../../infrastructure/storage/documentZip';
import { archivePlan, archiveSelection, archiveTarget } from './documentArchive';
import { DocumentArchiveTickets } from './DocumentArchiveTickets';
import { ArchiveReviews } from './ArchiveReviews';
import { Readable } from 'node:stream';
import type { ArchiveTarget } from '../../../contracts/documentArchive';
import { WebDavController } from './webdav/WebDavController';

const RESOURCE = 'processDocuments';

interface UploadedFile {
  path: string;
  originalname: string;
  mimetype?: string;
  size: number;
}

type UploadContext = Context & { files?: UploadedFile[] };

export interface ProcessDocumentsActions {
  permitRecord?: import('../../application/DocumentDrive').RecordListing;
  list: ListProcessDocuments;
  integrity: DocumentIntegrity;
  permitCatalog: ReadPermitCatalog;
  companyFileCatalog: ReadCompanyFileCatalog;
  search: SearchCatalogDocuments;
  createFolder: CreateProcessDocumentFolder;
  uploadFiles: UploadProcessDocuments;
  download: DownloadProcessDocument;
  preview: PreviewDocument;
  deleteFile: DeleteProcessDocument;
  deleteAttachment: DeleteRecordAttachment;
  folderDeleteSummary: GetProcessDocumentFolderDeleteSummary;
  deleteFolder: DeleteProcessDocumentFolder;
  attachDraftDocuments: AttachDraftDocumentsToProcess;
  folderPatterns: ManageDocumentFolderPatterns;
  accessJournal: ReadDocumentAccessJournal;
  saveAccessChanges: SaveDocumentAccessChanges;
  setFolderAccess: SetDocumentFolderAccess;
  getFolderConstraints: GetDocumentFolderConstraints;
  renameEntry: RenameProcessDocumentEntry;
}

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
    const drive =
      enableWebDav &&
      new WebDavController(
        this.actions,
        (actor) => new DocumentDrive(this.actions, (id, user) => this.access.sectionPermissions(id, user), actor),
      );
    if (drive) {
      drive.register(this.plugin);
      this.plugin.app.acl.allow(RESOURCE, 'webdav', 'loggedIn');
    }
    this.plugin.app.resourceManager.define({
      name: RESOURCE,
      actions: {
        ...(drive && {
          webdav: (ctx: Context, next: Next) => this.handle(ctx, () => drive.serve(ctx, this.actor(ctx), next)),
        }),
        list: this.list,
        checkIntegrity: this.checkIntegrity,
        documentEvents: this.documentEvents,
        forgetMissing: this.forgetMissing,
        restoreMissing: this.restoreMissing,
        catalogList: this.catalogList,
        catalogRunFolders: this.catalogRunFolders,
        openCatalogAttachment: this.openCatalogAttachment,
        permitCatalogFolders: this.permitCatalogFolders,
        permitCatalogFiles: this.permitCatalogFiles,
        openPermitCatalogFile: this.openPermitCatalogFile,
        search: this.search,
        archiveContents: this.archiveContents,
        prepareArchive: this.prepareArchive,
        prepareDownload: this.prepareDownload,
        downloadStatus: this.downloadStatus,
        downloadArchive: this.downloadArchive,
        createFolder: this.createFolder,
        uploadFiles: this.uploadFiles,
        download: this.download,
        preview: this.preview,
        deleteFile: this.deleteFile,
        deleteAttachment: this.deleteAttachment,
        folderDeleteSummary: this.folderDeleteSummary,
        deleteFolder: this.deleteFolder,
        getFolderPatternAccess: this.getFolderPatternAccess,
        accessJournal: this.accessJournal,
        setFolderPatternAccess: this.setFolderPatternAccess,
        saveAccessChanges: this.saveAccessChanges,
        listCompanyFolderPatterns: this.listCompanyFolderPatterns,
        setFolderAccess: this.setFolderAccess,
        getFolderConstraints: this.getFolderConstraints,
        renameEntry: this.renameEntry,
        sectionPermissions: this.sectionPermissions,
        attachmentPermissions: this.attachmentPermissions,
        getSectionAccess: this.getSectionAccess,
        setSectionAccess: this.setSectionAccess,
      },
    });
    for (const action of [
      'list',
      'checkIntegrity',
      'documentEvents',
      'forgetMissing',
      'restoreMissing',
      'catalogList',
      'catalogRunFolders',
      'openCatalogAttachment',
      'permitCatalogFolders',
      'permitCatalogFiles',
      'openPermitCatalogFile',
      'search',
      'archiveContents',
      'prepareArchive',
      'prepareDownload',
      'downloadStatus',
      'downloadArchive',
      'createFolder',
      'uploadFiles',
      'download',
      'preview',
      'deleteFile',
      'deleteAttachment',
      'folderDeleteSummary',
      'deleteFolder',
      'getFolderPatternAccess',
      'accessJournal',
      'setFolderPatternAccess',
      'saveAccessChanges',
      'listCompanyFolderPatterns',
      'setFolderAccess',
      'getFolderConstraints',
      'renameEntry',
      'sectionPermissions',
      'attachmentPermissions',
      'getSectionAccess',
      'setSectionAccess',
    ]) {
      this.plugin.app.acl.allow(RESOURCE, action, 'loggedIn');
    }
    this.plugin.app.resourceManager.use(
      async (context, next) => {
        const resource = context.action?.resourceName;
        const name = resource?.split('.').pop();
        const actor = this.actor(context as Context);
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
          await this.handle(context as Context, async () => {
            const id = this.ownerId(context.action?.sourceId);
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

  private catalogIdentifier(value: unknown): string {
    const id = documentRecordId(value);
    if (!id) throw new ProcessDocumentsError('INVALID_DOCUMENT_SCOPE', 'Некорректный идентификатор каталога.');
    return id;
  }

  private readonly catalogList = async (context: Context, next: Next): Promise<void> => {
    await this.handle(context, async () => {
      const { query, page } = parseCatalogList(this.actionValues(context));
      context.body = await this.actions.companyFileCatalog.list(query, page, this.actor(context));
      await next();
    });
  };

  private readonly catalogRunFolders = async (context: Context, next: Next): Promise<void> => {
    await this.handle(context, async () => {
      const companyId = this.catalogIdentifier(this.actionValues(context).companyId);
      context.body = { folders: await this.actions.companyFileCatalog.runFolders(companyId, this.actor(context)) };
      await next();
    });
  };

  private readonly openCatalogAttachment = async (context: Context, next: Next): Promise<void> => {
    await this.handle(context, async () => {
      const { companyId, contractId, attachmentId } = this.actionValues(context);
      const file = await this.actions.companyFileCatalog.open(
        this.catalogIdentifier(companyId),
        this.catalogIdentifier(contractId),
        this.catalogIdentifier(attachmentId),
        this.actor(context),
      );
      this.sendCatalogFile(context, file);
      await next();
    });
  };

  private readonly permitCatalogFolders = async (context: Context, next: Next): Promise<void> => {
    await this.handle(context, async () => {
      const { companyId } = this.actionValues(context);
      context.body = {
        folders: await this.actions.permitCatalog.folders(this.catalogIdentifier(companyId), this.actor(context)),
      };
      await next();
    });
  };

  private readonly permitCatalogFiles = async (context: Context, next: Next): Promise<void> => {
    await this.handle(context, async () => {
      const { companyId, permitId } = this.actionValues(context);
      context.body = {
        files: await this.actions.permitCatalog.files(
          this.catalogIdentifier(companyId),
          this.catalogIdentifier(permitId),
          this.actor(context),
        ),
      };
      await next();
    });
  };

  private readonly openPermitCatalogFile = async (context: Context, next: Next): Promise<void> => {
    await this.handle(context, async () => {
      const { companyId, permitId, attachmentId } = this.actionValues(context);
      const file = await this.actions.permitCatalog.open(
        this.catalogIdentifier(companyId),
        this.catalogIdentifier(permitId),
        this.catalogIdentifier(attachmentId),
        this.actor(context),
      );
      this.sendCatalogFile(context, file);
      await next();
    });
  };

  private sendCatalogFile(context: Context, file: { filename: string; content: unknown }) {
    for (const [name, value] of Object.entries(
      fileResponseHeaders({ fileName: file.filename, mimeType: 'application/octet-stream' }),
    ))
      context.set(name, value);
    context.body = file.content;
  }

  private readonly search = async (context: Context, next: Next): Promise<void> => {
    await this.handle(context, async () => {
      const request = parseCatalogSearch(this.actionValues(context));
      context.body = await this.actions.search.execute(request, this.actor(context));
      await next();
    });
  };

  private readonly list = async (context: Context, next: Next): Promise<void> => {
    await this.handle(context, async () => {
      const values = this.actionValues(context);
      const result = await this.actions.list.execute(
        {
          ...this.owner(values),
          shipmentId: parseIdentifier(values.shipmentId),
          draftToken: this.draftToken(values),
          folderId: normalizeNullableIdentifier(values.folderId),
          actor: this.actor(context),
        },
        true,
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
      await next();
    });
  };

  private readonly createFolder = async (context: Context, next: Next): Promise<void> => {
    await this.handle(context, async () => {
      const values = this.actionValues(context);
      const folder = await this.actions.createFolder.execute({
        ...this.owner(values),
        shipmentId: parseIdentifier(values.shipmentId),
        draftToken: this.draftToken(values),
        parentFolderId: normalizeNullableIdentifier(values.parentFolderId ?? values.parent_folder_id),
        title: String(values.title || ''),
        actor: this.actor(context),
      });
      context.body = this.serializeFolder(folder);
      await next();
    });
  };

  private readonly renameEntry = async (context: Context, next: Next): Promise<void> => {
    await this.handle(context, async () => {
      if (context.method !== 'POST') context.throw(405);
      const { kind, id, title, ...values } = this.actionValues(context);
      if ((kind !== 'folder' && kind !== 'file') || typeof title !== 'string') {
        throw new ProcessDocumentsError('INVALID_DOCUMENT_NAME', 'Укажите файл или папку и новое имя.');
      }
      await this.actions.renameEntry.execute({
        kind,
        id: this.requiredIdentifier(
          id,
          kind === 'folder' ? 'FOLDER_NOT_FOUND' : 'DOCUMENT_NOT_FOUND',
          'Запись не найдена.',
        ),
        title,
        draftToken: this.draftToken(values),
        actor: this.actor(context),
      });
      context.body = { success: true };
      await next();
    });
  };

  private integrityActor(context: Context) {
    if (context.method !== 'POST') context.throw(405);
    const actor = this.actor(context);
    this.actions.integrity.assertAdmin(actor);
    return actor;
  }

  private readonly checkIntegrity = async (context: Context, next: Next) => {
    await this.handle(context, async () => {
      const actor = this.integrityActor(context);
      const { after, documentId } = this.actionValues(context);
      if (after != null && documentId != null) context.throw(400, 'Выберите один режим проверки.');
      context.body = await this.actions.integrity.scan(
        actor,
        after == null ? undefined : this.catalogIdentifier(after),
        documentId == null ? undefined : this.catalogIdentifier(documentId),
      );
      await next();
    });
  };

  private readonly documentEvents = async (context: Context, next: Next) => {
    await this.handle(context, async () => {
      const actor = this.integrityActor(context);
      const { before } = this.actionValues(context);
      context.body = await this.actions.integrity.history(
        actor,
        before == null ? undefined : this.catalogIdentifier(before),
      );
      await next();
    });
  };

  private repairTarget(context: Context) {
    const { documentId, version } = this.asRecord(context.request.body);
    if (typeof version !== 'string' || !/^[0-9a-f]{64}$/.test(version)) {
      throw new ProcessDocumentsError('INVALID_DOCUMENT_SCOPE', 'Повторите проверку файла.');
    }
    return { id: this.catalogIdentifier(documentId), version };
  }

  private readonly forgetMissing = async (context: Context, next: Next) => {
    await this.handle(context, async () => {
      const actor = this.integrityActor(context);
      const { id, version } = this.repairTarget(context);
      if (this.asRecord(context.request.body).confirm !== true) context.throw(400, 'Подтвердите удаление записи.');
      await this.actions.integrity.repair(actor, id, version, { kind: 'forget' });
      context.body = true;
      await next();
    });
  };

  private readonly restoreMissing = async (context: UploadContext, next: Next) => {
    await this.handle(context, async () => {
      const actor = this.integrityActor(context);
      if (context.request.length == null || context.request.length > (await temporarySpace())) {
        context.throw(413, 'Проверьте размер файла и свободное место на сервере.');
      }
      try {
        await this.upload(context, async () => undefined);
        const { id, version } = this.repairTarget(context);
        const files = context.files ?? [];
        if (files.length !== 1) context.throw(400, 'Выберите один файл.');
        validateUploadBatch(files, documentTransfer);
        const { path, size } = files[0];
        const [originalName] = resolveUploadedFilePaths(this.asRecord(context.request.body).filePaths, files);
        const mimeType = await inspectUpload({ path, size, originalName }, documentTransfer);
        await this.actions.integrity.repair(actor, id, version, {
          kind: 'restore',
          file: { path, size, mimeType, originalName },
        });
        context.body = true;
        await next();
      } finally {
        await this.removeTemporaryFiles(context.files ?? []);
      }
    });
  };

  private readonly uploadFiles = async (context: UploadContext, next: Next): Promise<void> => {
    await this.handle(context, async () => {
      if (context.request.length == null || context.request.length > (await temporarySpace())) {
        context.throw(413, 'Проверьте размер загрузки и свободное место на сервере.');
      }
      try {
        await this.upload(context, async () => undefined);
        const files = context.files || [];
        const values = this.actionValues(context);
        const profile = values.draftToken ? processDocumentUpload : documentTransfer;
        validateUploadBatch(files, profile);
        const filePaths = resolveUploadedFilePaths(values.filePaths, files);
        const verifiedFiles: UploadedDocumentFile[] = [];
        for (const [index, file] of files.entries()) {
          const originalName = filePaths[index];
          verifiedFiles.push({
            path: file.path,
            originalName,
            mimeType: await inspectUpload({ path: file.path, originalName, size: file.size }, profile),
            size: file.size,
          });
        }
        const result = await this.actions.uploadFiles.execute({
          ...this.owner(values),
          shipmentId: parseIdentifier(values.shipmentId),
          draftToken: this.draftToken(values),
          folderId: normalizeNullableIdentifier(values.folderId),
          files: verifiedFiles,
          emptyFolders: parseUploadedEmptyFolders(values.emptyFolders),
          actor: this.actor(context),
        });
        context.body = {
          folders: result.folders.map((folder) => this.serializeFolder(folder)),
          files: result.files.map((document) => this.serializeDocument(document)),
        };
        await next();
      } finally {
        await this.removeTemporaryFiles(context.files || []);
      }
    });
  };

  private readonly preview = async (context: Context, next: Next): Promise<void> => {
    await this.handle(context, async () => {
      const values = this.actionValues(context);
      const { collection } = values;
      let source: PreviewSource;
      if (collection === undefined) {
        source = { documentId: this.catalogIdentifier(values.documentId), draftToken: this.draftToken(values) };
      } else if (collection === 'contracts' || collection === 'permit_documents' || collection === 'our_companies') {
        source = {
          collection,
          recordId: this.catalogIdentifier(values.recordId),
          attachmentId: this.catalogIdentifier(values.attachmentId),
          ...(values.companyId != null && { companyId: this.catalogIdentifier(values.companyId) }),
        };
      } else throw new ProcessDocumentsError('INVALID_DOCUMENT_SCOPE', 'Неизвестный источник документа.');
      context.set('Cache-Control', 'private, no-store');
      context.body = await this.actions.preview.execute(source, this.actor(context));
      await next();
    });
  };

  private async readArchive(context: Context, target: ArchiveTarget) {
    const drive = new DocumentDrive(
      {
        ...this.actions,
        list: {
          execute: (input, partial) => this.actions.list.execute(input, partial, 'archive'),
          assertCargoParent: this.actions.list.assertCargoParent?.bind(this.actions.list),
        },
      },
      (id, actor) => this.access.sectionPermissions(id, actor),
      this.actor(context),
      (id, actor) => this.access.cargoOrders(id, actor),
    );
    const controller = new AbortController();
    const abort = () => controller.abort();
    context.res?.once('close', abort);
    try {
      return await new ReadDocumentArchive(drive, controller.signal).execute(target);
    } finally {
      context.res?.off('close', abort);
    }
  }

  private readonly archiveContents = async (context: Context, next: Next): Promise<void> => {
    await this.handle(context, async () => {
      if (context.method !== 'POST') context.throw(405);
      const target = archiveTarget(this.actionValues(context));
      const actor = this.actor(context);
      const cached = this.reviews.find(actor, target);
      const root = cached ?? archivePlan.snapshot(await this.readArchive(context, target));
      const page = archivePlan.page(root, target.offset);
      const snapshot = cached
        ? target.snapshot
        : (page.root.totals?.available ?? 0) > 0 && !target.snapshot
          ? this.reviews.save(actor, target.path, root)
          : undefined;
      context.set('Cache-Control', 'private, no-store');
      context.body = { ...page, snapshot };
      await next();
    });
  };

  private readonly prepareArchive = async (context: Context, next: Next): Promise<void> => {
    await this.handle(context, async () => {
      if (context.method !== 'POST') context.throw(405);
      const selection = archiveSelection(this.actionValues(context));
      context.set('Cache-Control', 'private, no-store');
      context.body = this.archiveTickets.issue(context, this.actor(context), selection);
      await next();
    });
  };

  private readonly prepareDownload = async (context: Context, next: Next): Promise<void> => {
    await this.handle(context, async () => {
      if (context.method !== 'POST') context.throw(405);
      const values = this.actionValues(context);
      const { source, collection } = values;
      let selection: PreviewSource;
      if (source === 'document') {
        selection = { documentId: this.catalogIdentifier(values.documentId), draftToken: this.draftToken(values) };
      } else if (source === 'permit' || source === 'contract') {
        selection = {
          collection: source === 'contract' ? 'contracts' : 'permit_documents',
          companyId: this.catalogIdentifier(values.companyId),
          recordId: this.catalogIdentifier(source === 'contract' ? values.contractId : values.permitId),
          attachmentId: this.catalogIdentifier(values.attachmentId),
        };
      } else if (
        source === 'attachment' &&
        (!values.field || values.field === 'documents') &&
        (collection === 'our_companies' || collection === 'contracts' || collection === 'permit_documents')
      ) {
        selection = {
          collection,
          recordId: this.catalogIdentifier(values.recordId),
          attachmentId: this.catalogIdentifier(values.attachmentId),
        };
      } else throw new ProcessDocumentsError('INVALID_DOCUMENT_SCOPE', 'Укажите источник файла.');
      context.set('Cache-Control', 'private, no-store');
      context.body = this.archiveTickets.issue(context, this.actor(context), selection);
      await next();
    });
  };

  private readonly downloadStatus = async (context: Context, next: Next): Promise<void> => {
    await this.handle(context, async () => {
      if (context.method !== 'POST') context.throw(405);
      context.set('Cache-Control', 'private, no-store');
      context.body = this.archiveTickets.status(context, this.actor(context), this.actionValues(context).ticket);
      await next();
    });
  };

  private readonly downloadArchive = async (context: Context, next: Next): Promise<void> => {
    await this.handle(context, async () => {
      if (context.method !== 'POST') context.throw(405);
      const actor = this.actor(context);
      const transfer = this.archiveTickets.take(context, actor);
      const values = transfer?.selection ?? archiveSelection(this.actionValues(context));
      context.withoutDataWrapping = true;
      context.set('X-Accel-Buffering', 'no');
      const progress = transfer?.progress;
      if ('path' in values) {
        const review = this.reviews.find(actor, values, true);
        const root = await this.readArchive(context, values);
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
        const file = await this.actions.preview.open(values, actor, 'download');
        const headers = fileResponseHeaders({
          fileName: file.filename,
          mimeType: 'application/octet-stream',
          size: 'size' in file && typeof file.size === 'number' ? file.size : undefined,
        });
        for (const [name, value] of Object.entries(headers)) context.set(name, value);
        context.body = file.content;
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
      await next();
    });
  };

  private readonly download = async (context: Context, next: Next): Promise<void> => {
    await this.handle(context, async () => {
      const values = this.actionValues(context);
      const result = await this.actions.download.execute({
        documentId: this.requiredIdentifier(
          values.documentId ?? values.id,
          'DOCUMENT_NOT_FOUND',
          'Документ не найден.',
        ),
        draftToken: this.draftToken(values),
        actor: this.actor(context),
      });
      const headers = fileResponseHeaders({
        fileName: result.filename,
        mimeType: 'application/octet-stream',
        size: result.size,
      });
      for (const [name, value] of Object.entries(headers)) context.set(name, value);
      context.body = result.content;
      await next();
    });
  };

  private readonly deleteFile = async (context: Context, next: Next): Promise<void> => {
    await this.handle(context, async () => {
      const values = this.actionValues(context);
      await this.actions.deleteFile.execute({
        documentId: this.requiredIdentifier(
          values.documentId ?? values.id,
          'DOCUMENT_NOT_FOUND',
          'Документ не найден.',
        ),
        draftToken: this.draftToken(values),
        actor: this.actor(context),
      });
      context.body = true;
      await next();
    });
  };

  private readonly folderDeleteSummary = async (context: Context, next: Next): Promise<void> => {
    await this.handle(context, async () => {
      const values = this.actionValues(context);
      context.body = await this.actions.folderDeleteSummary.execute({
        folderId: this.requiredIdentifier(
          values.folderId ?? values.id,
          'FOLDER_NOT_FOUND',
          'Папка документов не найдена.',
        ),
        draftToken: this.draftToken(values),
        actor: this.actor(context),
      });
      await next();
    });
  };

  private readonly deleteFolder = async (context: Context, next: Next): Promise<void> => {
    await this.handle(context, async () => {
      const values = this.actionValues(context);
      await this.actions.deleteFolder.execute({
        folderId: this.requiredIdentifier(
          values.folderId ?? values.id,
          'FOLDER_NOT_FOUND',
          'Папка документов не найдена.',
        ),
        draftToken: this.draftToken(values),
        actor: this.actor(context),
      });
      context.body = true;
      await next();
    });
  };

  private readonly getFolderConstraints = async (context: Context, next: Next): Promise<void> => {
    await this.handle(context, async () => {
      this.assertSettingsAccess(context);
      const values = this.actionValues(context);
      const companyId = this.ownerId(values.companyId);
      const actor = this.actor(context);
      if (values.virtualFolder === 'corporate' && companyId) {
        const parentId =
          values.folderId == null
            ? null
            : this.requiredIdentifier(values.folderId, 'FOLDER_NOT_FOUND', 'Папка не найдена.');
        context.body = {
          constraints: await this.actions.getFolderConstraints.virtualCorporate(companyId, parentId, actor),
        };
      } else {
        const folderId = this.requiredIdentifier(values.folderId, 'FOLDER_NOT_FOUND', 'Папка не найдена.');
        context.body = { constraints: await this.actions.getFolderConstraints.execute(folderId, companyId, actor) };
      }
      await next();
    });
  };

  private readonly listCompanyFolderPatterns = async (context: Context, next: Next): Promise<void> => {
    await this.handle(context, async () => {
      this.assertSettingsAccess(context);
      context.body = { folders: await this.actions.folderPatterns.companyRoots(this.actor(context)) };
      await next();
    });
  };

  private readonly accessJournal = async (context: Context, next: Next): Promise<void> => {
    await this.handle(context, async () => {
      this.assertSettingsAccess(context);
      context.body = await this.actions.accessJournal.execute(this.actor(context));
      await next();
    });
  };

  private readonly getFolderPatternAccess = async (context: Context, next: Next): Promise<void> => {
    await this.handle(context, async () => {
      this.assertSettingsAccess(context);
      const folderId = documentRecordId(this.actionValues(context).folderId);
      if (!folderId) throw new ProcessDocumentsError('INVALID_DOCUMENT_SCOPE', 'Укажите папку.');
      context.body = await this.actions.folderPatterns.get(folderId, this.actor(context));
      await next();
    });
  };

  private readonly setFolderPatternAccess = async (context: Context, next: Next): Promise<void> => {
    await this.handle(context, async () => {
      if (context.method !== 'POST') context.throw(405);
      this.assertSettingsAccess(context);
      const values = this.actionValues(context);
      const changes = [this.parseAccessChange({ ...values, kind: 'pattern' })];
      if (values.local !== undefined)
        changes.push(
          this.parseAccessChange({ ...this.asRecord(values.local), kind: 'folder', folderId: values.folderId }),
        );
      await this.actions.saveAccessChanges.execute(changes, this.actor(context));
      this.reviews.clear();
      context.body = true;
      await next();
    });
  };

  private readonly saveAccessChanges = async (context: Context, next: Next): Promise<void> => {
    await this.handle(context, async () => {
      if (context.method !== 'POST') context.throw(405);
      this.assertSettingsAccess(context);
      const { changes } = this.actionValues(context);
      if (!Array.isArray(changes) || !changes.length || changes.length > maxDocumentAccessChanges) {
        throw new ProcessDocumentsError('INVALID_FOLDER_ACCESS', 'Неверное количество настроек доступа.');
      }
      await this.actions.saveAccessChanges.execute(
        changes.map((item) => this.parseAccessChange(item)),
        this.actor(context),
      );
      this.reviews.clear();
      context.body = true;
      await next();
    });
  };

  private parseAccessChange(value: unknown): DocumentAccessChange {
    const item = this.asRecord(value);
    if (item.kind === 'section') {
      const section = documentSections.find((section) => section === item.section);
      const companyId = documentRecordId(item.companyId);
      if (!section || (item.companyId != null && !companyId))
        throw new ProcessDocumentsError('INVALID_DOCUMENT_SCOPE', 'Укажите раздел и компанию.');
      return {
        kind: 'section',
        section,
        companyId,
        rules: this.parseSectionRules(item.rules),
        expectedRules: this.parseSectionRules(item.expectedRules),
      };
    }
    const folderId = documentRecordId(item.folderId);
    if (item.kind === 'folder') {
      if (!folderId) throw new ProcessDocumentsError('INVALID_DOCUMENT_SCOPE', 'Укажите папку.');
      return {
        kind: 'folder',
        folderId,
        grants: this.parseGrants(item.grants),
        expectedGrants: this.parseGrants(item.expectedGrants),
      };
    }
    if (
      item.kind !== 'pattern' ||
      (item.folderId !== undefined && !folderId) ||
      typeof item.key !== 'string' ||
      !item.key.length ||
      item.key.length > 200000
    ) {
      throw new ProcessDocumentsError('INVALID_DOCUMENT_SCOPE', 'Укажите образец папки.');
    }
    return {
      kind: 'pattern',
      folderId,
      key: item.key,
      rules: this.parseSectionRules(item.rules),
      expectedRules: this.parseSectionRules(item.expectedRules),
    };
  }

  private readonly setFolderAccess = async (context: Context, next: Next): Promise<void> => {
    await this.handle(context, async () => {
      const values = this.actionValues(context);
      const folderId = this.requiredIdentifier(values.folderId, 'FOLDER_NOT_FOUND', 'Папка не найдена.');
      const expectedGrants = values.expectedGrants === undefined ? undefined : this.parseGrants(values.expectedGrants);
      await this.actions.setFolderAccess.execute(
        folderId,
        this.parseGrants(values.grants),
        this.actor(context),
        expectedGrants,
      );
      this.reviews.clear();
      context.body = true;
      await next();
    });
  };

  private readonly sectionPermissions = async (context: Context, next: Next): Promise<void> => {
    await this.handle(context, async () => {
      const companyId = this.ownerId(this.actionValues(context).companyId);
      context.body = await this.access.sectionPermissions(companyId, this.actor(context));
      await next();
    });
  };

  private readonly attachmentPermissions = async (context: Context, next: Next): Promise<void> => {
    await this.handle(context, async () => {
      const values = this.actionValues(context);
      const section =
        typeof values.resource === 'string' && values.resource.endsWith('.documents')
          ? nativeAttachmentSection(values.resource)
          : undefined;
      const id = this.ownerId(values.recordId);
      if (!section || !id) throw new ProcessDocumentsError('INVALID_DOCUMENT_SCOPE', 'Укажите карточку документа.');
      context.body = await this.access.attachmentPermissions(section, id, this.actor(context));
      await next();
    });
  };

  private readonly getSectionAccess = async (context: Context, next: Next): Promise<void> => {
    await this.handle(context, async () => {
      this.assertSettingsAccess(context);
      const { section, companyId } = this.sectionTarget(this.actionValues(context));
      if (companyId) await this.access.assertCompanyExists(companyId);
      context.body = await this.sectionAccess.get(section, companyId);
      await next();
    });
  };

  private readonly setSectionAccess = async (context: Context, next: Next): Promise<void> => {
    await this.handle(context, async () => {
      if (context.method !== 'POST') context.throw(405);
      this.assertSettingsAccess(context);
      const values = this.actionValues(context);
      const { section, companyId } = this.sectionTarget(values);
      if (companyId) await this.access.assertCompanyExists(companyId);
      const expectedRules =
        values.expectedRules === undefined ? undefined : this.parseSectionRules(values.expectedRules);
      await this.sectionAccess.save(section, companyId, this.parseSectionRules(values.rules), expectedRules);
      this.reviews.clear();
      context.body = true;
      await next();
    });
  };

  private assertSettingsAccess(context: Context) {
    if (!this.actor(context).isRoot) {
      throw new ProcessDocumentsError('DOCUMENT_ACCESS_DENIED', 'Настройка доступа доступна администратору.');
    }
  }

  private sectionTarget(values: Record<string, unknown>) {
    const section = documentSections.find((item) => item === values.section);
    if (!section) throw new ProcessDocumentsError('INVALID_DOCUMENT_SCOPE', 'Укажите раздел документов.');
    return { section, companyId: this.ownerId(values.companyId) };
  }

  private parseSectionRules(value: unknown): DocumentAccessRule[] {
    if (!Array.isArray(value) || value.length > 1000) {
      throw new ProcessDocumentsError('INVALID_FOLDER_ACCESS', 'Неверный список разрешений.');
    }
    const subjects = new Set<string>();
    return value.map((item) => {
      const { kind, subject, rights } = this.asRecord(item);
      const entries = Object.entries(this.asRecord(rights));
      if (
        (kind !== 'role' && kind !== 'user') ||
        typeof subject !== 'string' ||
        !(kind === 'role' ? /^[a-zA-Z0-9_.-]{1,128}$/ : /^[1-9][0-9]{0,18}$/).test(subject) ||
        subjects.has(`${kind}:${subject}`) ||
        !entries.length ||
        entries.some(
          ([key, permission]) => !documentRights.some((right) => right === key) || typeof permission !== 'boolean',
        )
      )
        throw new ProcessDocumentsError('INVALID_FOLDER_ACCESS', 'Неверная роль, пользователь или право.');
      subjects.add(`${kind}:${subject}`);
      return { kind, subject, rights: Object.fromEntries(entries) };
    });
  }

  private readonly deleteAttachment = async (context: Context, next: Next): Promise<void> => {
    await this.handle(context, async () => {
      if (context.method !== 'POST') context.throw(405);
      const dataSource = context.get('x-data-source');
      if (dataSource && dataSource !== 'main') context.throw(400, 'Вложения доступны только в основном источнике.');
      const values = this.asRecord(context.request.body);
      const section = nativeAttachmentSection(`${values.collection}.${values.field}`);
      if (section) {
        const id = this.ownerId(values.recordId);
        if (!id) throw new ProcessDocumentsError('INVALID_DOCUMENT_SCOPE', 'Укажите карточку документа.');
        await this.access.assertAttachmentSection(section, id, 'delete', this.actor(context));
      }
      await this.actions.deleteAttachment.execute(values, this.actor(context));
      context.body = true;
      await next();
    });
  };

  private parseGrants(value: unknown): FolderAccess | null {
    if (value === null) return null;
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      const { rules, defaultAllow } = this.asRecord(value);
      return { rules: this.parseSectionRules(rules), ...(defaultAllow === false && { defaultAllow }) };
    }
    if (!Array.isArray(value) || value.length > 100) {
      throw new ProcessDocumentsError('INVALID_FOLDER_ACCESS', 'Неверный список разрешений.');
    }
    return value.map((item) => {
      const { kind, subject, level } = this.asRecord(item);
      if (
        (kind !== 'role' && kind !== 'user') ||
        typeof subject !== 'string' ||
        !(kind === 'role' ? /^[a-zA-Z0-9_.-]{1,128}$/ : /^[1-9][0-9]{0,18}$/).test(subject) ||
        (level !== 'read' && level !== 'write' && level !== 'delete')
      ) {
        throw new ProcessDocumentsError('INVALID_FOLDER_ACCESS', 'Неверная роль, пользователь или уровень доступа.');
      }
      return { kind, subject, level };
    });
  }

  private actionValues(context: Context): Record<string, unknown> {
    const request = this.asRecord(context.request);
    return {
      ...this.asRecord(request.body),
      ...this.asRecord(context.action?.params?.values),
      ...this.asRecord(context.action?.params),
      ...this.asRecord(context.query),
    };
  }

  private actor(context: Context): DocumentActor {
    const roles = documentRoles(context.state);
    return {
      userId: parseIdentifier(
        context.state?.currentUser?.id ?? context.state?.currentUserId ?? context.state?.user?.id,
      ),
      isRoot: roles.includes('root'),
      roles,
      authorizationContext: context,
    };
  }

  private ownerId(value: unknown): string | null {
    if (value == null) return null;
    if (
      (typeof value !== 'string' && typeof value !== 'number') ||
      !/^[1-9][0-9]{0,18}$/.test(String(value)) ||
      (String(value).length === 19 && String(value) > '9223372036854775807')
    ) {
      throw new ProcessDocumentsError('INVALID_DOCUMENT_SCOPE', 'Неверный идентификатор компании или ТС.');
    }
    return String(value);
  }

  private owner(values: Record<string, unknown>) {
    const companyId = this.ownerId(values.companyId);
    const runId = this.ownerId(values.runId);
    const cargoOrderId = this.ownerId(values.cargoOrderId);
    const companyArea = values.companyArea;
    if (companyArea != null && (!isCompanyDocumentArea(companyArea) || !companyId || runId)) {
      throw new ProcessDocumentsError('INVALID_DOCUMENT_SCOPE', 'Укажите папку компании.');
    }
    return {
      companyId,
      runId,
      ...(cargoOrderId && { cargoOrderId }),
      ...(isCompanyDocumentArea(companyArea) && { companyArea }),
    };
  }

  private draftToken(values: Record<string, unknown>): string | null {
    return parseDraftToken(values.draftToken ?? values.draft_token ?? values[PROCESS_DOCUMENTS_DRAFT_FIELD]);
  }

  private requiredIdentifier(value: unknown, code: ProcessDocumentsErrorCode, message: string): string {
    const identifier = parseIdentifier(value);
    if (!identifier) {
      throw new ProcessDocumentsError(code, message);
    }
    return identifier;
  }

  private serializeFolder(folder: DocumentFolderRecord, canManageAccess = false) {
    return {
      id: folder.id,
      title: folder.title,
      shipment_id: folder.shipmentId,
      draft_token: folder.draftToken,
      parent_folder_id: folder.parentFolderId,
      createdById: folder.createdById,
      createdAt: folder.createdAt instanceof Date ? folder.createdAt.toISOString() : folder.createdAt,
      updatedAt: folder.updatedAt,
      type: 'folder',
      ...(canManageAccess ? { grants: folder.grants ?? null } : {}),
      author: folder.author || '',
    };
  }

  private serializeDocument(document: ProcessDocumentRecord) {
    return {
      id: document.id,
      title: document.title,
      original_filename: document.originalFilename,
      shipment_id: document.shipmentId,
      draft_token: document.draftToken,
      folder_id: document.folderId,
      mime_type: document.mimeType,
      file_size: document.fileSize,
      createdById: document.createdById,
      createdAt: document.createdAt instanceof Date ? document.createdAt.toISOString() : document.createdAt,
      updatedAt: document.updatedAt,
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

  private async handle(context: Context, work: () => Promise<void>): Promise<void> {
    if (!this.actor(context).userId) context.throw(401, 'Войдите в систему.');
    try {
      await work();
    } catch (error) {
      if (error instanceof InvalidUploadError) context.throw(400, error.message);
      if (error instanceof FileStorageError) {
        context.throw(error.code === 'not-found' ? 404 : error.code === 'conflict' ? 409 : 503, error.message);
      }
      if (error instanceof ProcessDocumentsError) {
        context.throw(this.statusFor(error.code), error.message);
      }
      if (error instanceof Error && 'code' in error && String(error.code).startsWith('LIMIT_')) {
        context.throw(413, 'Превышен лимит размера или количества файлов.');
      }
      throw error;
    }
  }

  private statusFor(code: ProcessDocumentsErrorCode): number {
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

  private asRecord(value: unknown): Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  }
}
