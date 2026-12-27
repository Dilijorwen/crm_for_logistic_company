/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { ReadFolderSizes } from '../application/ReadFolderSizes';
import { ReadCatalogFolderSizes } from '../application/ReadCatalogFolderSizes';
import { NocoBaseFolderSizeReader } from '../infrastructure/nocobase/NocoBaseFolderSizeReader';
import { DocumentIntegrity } from '../application/DocumentIntegrity';
import { DocumentArchiveTickets } from '../interfaces/http/DocumentArchiveTickets';
import { NocoBaseDocumentJournal } from '../infrastructure/persistence/nocobase/NocoBaseDocumentJournal';
import { createHash } from 'node:crypto';
import path from 'node:path';
import type { Plugin } from '@nocobase/server';
import PluginFileManager from '@nocobase/plugin-file-manager/server';
import type PluginFileStorage from '@log-company/plugin-file-storage';
import { DeleteRecordAttachment } from '../application/DeleteRecordAttachment';
import { ProcessDocumentsError } from '../domain/documents/DocumentErrors';
import { AttachDraftDocumentsToProcess } from '../application/AttachDraftDocumentsToProcess';
import { SaveDocumentAccessChanges } from '../application/SaveDocumentAccessChanges';
import { ManageDocumentFolderPatterns } from '../application/ManageDocumentFolderPatterns';
import { ReadDocumentAccessJournal } from '../application/ReadDocumentAccessJournal';
import { NocoBaseAccessJournalCatalog } from '../infrastructure/nocobase/NocoBaseAccessJournalCatalog';
import { NocoBaseFolderPatternCatalog } from '../infrastructure/nocobase/NocoBaseFolderPatternCatalog';
import { CreateProcessDocumentFolder } from '../application/CreateProcessDocumentFolder';
import { DocumentDeletionVersions } from '../application/DocumentDeletionVersions';
import { DeleteProcessDocument } from '../application/DeleteProcessDocument';
import { DeleteProcessDocumentFolder } from '../application/DeleteProcessDocumentFolder';
import { DeleteProcessDocumentsForProcess } from '../application/DeleteProcessDocumentsForProcess';
import { DocumentFolderService } from '../application/DocumentFolderService';
import { DocumentScopeService, type FormRemovalContext } from '../application/DocumentScopeService';
import { PreviewDocument } from '../application/PreviewDocument';
import { renderProtectedPreview } from '../infrastructure/storage/renderProtectedPreview';
import { readRecordFile } from '../infrastructure/nocobase/catalogAttachment';
import { permitArchive } from '../infrastructure/nocobase/permitArchive';
import { DownloadProcessDocument } from '../application/DownloadProcessDocument';
import { DocumentSectionAccess } from '../application/DocumentSectionAccess';
import { GetProcessDocumentFolderDeleteSummary } from '../application/GetProcessDocumentFolderDeleteSummary';
import { GetDocumentFolderConstraints } from '../application/GetDocumentFolderConstraints';
import { SetDocumentFolderAccess } from '../application/SetDocumentFolderAccess';
import { RenameProcessDocumentEntry } from '../application/RenameProcessDocumentEntry';
import { SearchCatalogDocuments } from '../application/SearchCatalogDocuments';
import { NocoBaseCatalogSearch } from '../infrastructure/nocobase/NocoBaseCatalogSearch';
import { NocoBasePermitCatalog } from '../infrastructure/nocobase/NocoBasePermitCatalog';
import { ReadCompanyFileCatalog } from '../application/ReadCompanyFileCatalog';
import { NocoBaseCompanyFileCatalog } from '../infrastructure/nocobase/NocoBaseCompanyFileCatalog';
import { ReadPermitCatalog } from '../application/ReadPermitCatalog';
import { createCatalogSearchCursorCodec } from '../infrastructure/nocobase/CatalogSearchCursorCodec';
import { ListProcessDocuments } from '../application/ListProcessDocuments';
import { UploadProcessDocuments } from '../application/UploadProcessDocuments';
import { PublishFormDocuments } from '../application/PublishFormDocuments';
import { ValidateDocumentFolderPlacement } from '../application/ValidateDocumentFolderPlacement';
import { ValidateProcessDocumentPlacement } from '../application/ValidateProcessDocumentPlacement';
import { NocoBaseApplicationLogger } from '../infrastructure/nocobase/NocoBaseApplicationLogger';
import { NocoBaseIdentifierGenerator } from '../infrastructure/nocobase/NocoBaseIdentifierGenerator';
import { NocoBaseProcessDocumentAccess } from '../infrastructure/nocobase/NocoBaseProcessDocumentAccess';
import { NocoBaseDocumentSectionRules } from '../infrastructure/nocobase/NocoBaseDocumentSectionRules';
import { NocoBaseRecordAttachmentRepository } from '../infrastructure/nocobase/NocoBaseRecordAttachmentRepository';
import { NocoBaseFormDocumentOwners } from '../infrastructure/nocobase/NocoBaseFormDocumentOwners';
import { NocoBaseFormDocumentReceipts } from '../infrastructure/persistence/nocobase/NocoBaseFormDocumentReceipts';
import { NocoBaseProcessDocumentsRepository } from '../infrastructure/persistence/nocobase/NocoBaseProcessDocumentsRepository';
import { CryptoStorageKeyGenerator } from '../infrastructure/storage/CryptoStorageKeyGenerator';
import { MinioDocumentStorage } from '../infrastructure/storage/minio/MinioDocumentStorage';
import { ProcessDocumentsHooks } from '../interfaces/hooks/ProcessDocumentsHooks';
import { ProcessDocumentsController } from '../interfaces/http/ProcessDocumentsController';
import { TemporaryDocumentDrafts } from '../infrastructure/storage/TemporaryDocumentDrafts';
import { MountedDocumentShare } from '../infrastructure/storage/MountedDocumentShare';
import { SharedProcessDocuments } from '../application/SharedProcessDocuments';
import { FormDocumentDraftsController } from '../interfaces/http/FormDocumentDraftsController';

import { DocumentLinks } from '../application/DocumentLinks';
import { documentActor } from '../interfaces/http/documentHttp';

export class ProcessDocumentsModule {
  constructor(private readonly plugin: Plugin) {}

  async initialize() {
    const repository = new NocoBaseProcessDocumentsRepository(this.plugin);
    const fileStorage = this.plugin.app.pm.get<PluginFileStorage>('@log-company/plugin-file-storage');
    const fileManager = this.plugin.app.pm.get(PluginFileManager);
    const storage = new MinioDocumentStorage(fileStorage);
    const logger = new NocoBaseApplicationLogger(this.plugin);
    const identifierGenerator = new NocoBaseIdentifierGenerator(this.plugin);
    const rules = new NocoBaseDocumentSectionRules(this.plugin);
    const sectionAccess = new DocumentSectionAccess(rules);
    const access = new NocoBaseProcessDocumentAccess(this.plugin, sectionAccess);
    const smbEnabled = this.plugin.app.name === 'main' && process.env.PROCESS_DOCUMENTS_SMB_ENABLED === 'true';
    const scopeService = new DocumentScopeService(repository, access, rules);
    const share = new MountedDocumentShare('/mnt/crm-files', '/run/log-company-smb.id');
    const journal = new NocoBaseDocumentJournal(this.plugin.db);
    const shared = smbEnabled
      ? new SharedProcessDocuments(
          share,
          repository,
          scopeService,
          identifierGenerator,
          (path, document) =>
            share.importFile(
              path,
              () => storage.open(document.storageKey),
              document.fileSize,
              async () => false,
            ),
          logger,
          storage,
          journal,
        )
      : undefined;
    const folderService = new DocumentFolderService(repository, scopeService, identifierGenerator, shared);
    const deleteProcessDocuments = new DeleteProcessDocumentsForProcess(repository, storage, shared);

    const sizeReader = new NocoBaseFolderSizeReader(this.plugin.db);
    const sizes = new ReadFolderSizes(sizeReader, scopeService, rules, (id, actor) => access.cargoOrders(id, actor));
    const digest = (value: string) => createHash('sha256').update(value).digest('hex');
    const deletionVersions = new DocumentDeletionVersions(digest);
    const actions = {
      deletionVersions,
      catalogSizes: new ReadCatalogFolderSizes(sizes, sizeReader, (id, actor) => access.sectionPermissions(id, actor)),
      integrity: new DocumentIntegrity(repository, scopeService, journal, share, digest, shared),
      list: new ListProcessDocuments(repository, scopeService, shared, sizes),
      companyFileCatalog: new ReadCompanyFileCatalog(
        new NocoBaseCompanyFileCatalog(this.plugin.db, fileManager),
        access,
      ),
      permitCatalog: new ReadPermitCatalog(new NocoBasePermitCatalog(this.plugin.db, fileManager), access),
      search: new SearchCatalogDocuments(
        (actor, request) => new NocoBaseCatalogSearch(this.plugin.db, scopeService, access, actor, request, sizes),
        createCatalogSearchCursorCodec(this.plugin.app.name),
      ),
      saveAccessChanges: new SaveDocumentAccessChanges(repository, scopeService, rules, (id, _actor, transaction) =>
        access.assertCompanyExists(id, transaction),
      ),
      accessJournal: new ReadDocumentAccessJournal(new NocoBaseAccessJournalCatalog(this.plugin), rules),
      folderPatterns: new ManageDocumentFolderPatterns(
        scopeService,
        rules,
        new NocoBaseFolderPatternCatalog(this.plugin),
      ),
      setFolderAccess: new SetDocumentFolderAccess(repository, scopeService),
      getFolderConstraints: new GetDocumentFolderConstraints(
        scopeService,
        sectionAccess,
        (scope) => access.documentCompanies(scope),
        async (id) => (await access.contractPolicy(id)).section,
      ),
      renameEntry: new RenameProcessDocumentEntry(repository, scopeService, shared),
      createFolder: new CreateProcessDocumentFolder(repository, scopeService, folderService),
      uploadFiles: new UploadProcessDocuments(
        repository,
        storage,
        new CryptoStorageKeyGenerator(),
        identifierGenerator,
        scopeService,
        folderService,
        logger,
        shared,
      ),
      download: new DownloadProcessDocument(scopeService, storage, shared),
      deleteFile: new DeleteProcessDocument(repository, scopeService, storage, deletionVersions, shared),
      deleteAttachment: new DeleteRecordAttachment(
        new NocoBaseRecordAttachmentRepository(
          this.plugin.db,
          (record) => {
            const config = [...fileManager.storagesCache].find(([id]) => String(id) === String(record.storageId))?.[1];
            const Storage = config && fileManager.storageTypes.get(config.type);
            if (config && Storage) {
              const store = new Storage(config);
              if (config.type === 'log-company-private-minio') {
                return { backend: 'minio', key: store.getFileKey(record) };
              }
              if (config.type === 'local' && !config.paranoid) {
                return { backend: 'local', key: store.getFileKey(record), storageId: String(record.storageId) };
              }
            }
            throw new ProcessDocumentsError(
              'ATTACHMENT_STORAGE_UNSUPPORTED',
              'Хранилище не поддерживает удаление из этого блока.',
            );
          },
          fileStorage.deletionQueue.enqueue.bind(fileStorage.deletionQueue),
          fileStorage.deletionQueue.enqueueLocal.bind(fileStorage.deletionQueue),
        ),
      ),
      folderDeleteSummary: new GetProcessDocumentFolderDeleteSummary(
        repository,
        scopeService,
        deletionVersions,
        shared,
      ),
      deleteFolder: new DeleteProcessDocumentFolder(repository, scopeService, storage, deletionVersions, shared),
      attachDraftDocuments: new AttachDraftDocumentsToProcess(repository, sectionAccess, scopeService.folderPatterns),
    };

    const reader = (storage: PluginFileManager | 'metadata') =>
      new PreviewDocument(
        actions.download,
        storage === 'metadata'
          ? new ReadCompanyFileCatalog(new NocoBaseCompanyFileCatalog(this.plugin.db, storage), access)
          : actions.companyFileCatalog,
        storage === 'metadata'
          ? new ReadPermitCatalog(new NocoBasePermitCatalog(this.plugin.db, storage), access)
          : actions.permitCatalog,
        async ({ collection, recordId, attachmentId }, actor, operation, tx) => {
          const section =
            collection === 'contracts' ? 'contracts' : collection === 'permit_documents' ? 'permits' : 'corporate';
          await access.assertAttachmentRead(section, recordId, actor, tx);
          if (operation === 'download') await access.assertAttachmentSection(section, recordId, 'download', actor, tx);
          return readRecordFile(this.plugin.db, storage, collection, recordId, attachmentId, tx);
        },
        renderProtectedPreview,
      );
    const preview = reader(fileManager);
    const archiveTickets = new DocumentArchiveTickets();
    archiveTickets.register(this.plugin);
    new ProcessDocumentsController(
      this.plugin,
      { ...actions, preview, permitRecord: permitArchive(this.plugin.db, fileManager, access) },
      logger,
      access,
      sectionAccess,
      archiveTickets,
    ).register(smbEnabled);
    const applicationKey = createHash('sha256').update(this.plugin.app.name).digest('hex').slice(0, 16);
    const temporaryDrafts = new TemporaryDocumentDrafts(
      path.resolve('storage', 'form-document-drafts', applicationKey),
      (error) =>
        logger.warn('Ошибка обработки временных файлов формы.', {
          code: error instanceof Error ? error.name : 'UnknownError',
        }),
    );
    await temporaryDrafts.start();
    this.plugin.app.on('beforeStop', () => temporaryDrafts.stop());
    new FormDocumentDraftsController(
      this.plugin,
      temporaryDrafts,
      new PublishFormDocuments(
        new NocoBaseFormDocumentOwners(this.plugin, fileManager, fileStorage, access),
        repository,
        folderService,
        actions.uploadFiles,
        scopeService,
      ),
      scopeService,
      new NocoBaseFormDocumentReceipts(this.plugin.db),
      async ({ resource, recordId }, actor) => {
        if (!recordId) return;
        const section =
          resource === 'permit_documents' ? 'permits' : resource === 'contracts' ? 'contracts' : 'corporate';
        await access.assertAttachmentSection(section, recordId, 'write', actor);
      },
      async (target, actor, transaction, recordChange) => {
        const { collection, recordId, field, attachmentId } = target;
        if (collection === 'our_companies' || collection === 'shipments' || collection === 'transport_runs') {
          const form: FormRemovalContext = {
            collection,
            recordId,
            transaction,
            recordChange,
          };
          const { deletionVersion } = target;
          if (field === 'folder')
            return actions.deleteFolder.execute(
              { folderId: attachmentId, draftToken: null, actor, deletionVersion },
              form,
            );
          return actions.deleteFile.execute(
            { documentId: attachmentId, draftToken: null, actor, deletionVersion },
            form,
          );
        }
        if (target.field === 'documents') {
          const section = target.collection === 'permit_documents' ? 'permits' : 'contracts';
          await access.assertAttachmentSection(section, target.recordId, 'delete', actor, transaction);
        }
        await actions.deleteAttachment.execute(target, actor, transaction);
      },
      logger,
    ).register();
    new ProcessDocumentsHooks(
      this.plugin,
      repository,
      storage,
      actions.attachDraftDocuments,
      deleteProcessDocuments,
      new ValidateDocumentFolderPlacement(scopeService),
      new ValidateProcessDocumentPlacement(scopeService),
      folderService,
    ).register();
    return {
      files: new DocumentLinks(
        scopeService,
        actions.download,
        reader('metadata'),
        preview,
        renderProtectedPreview,
        digest,
      ),
      actor: documentActor,
    };
  }
}
