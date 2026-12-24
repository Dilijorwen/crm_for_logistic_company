/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { AttachDraftDocumentsToProcess } from '../../application/AttachDraftDocumentsToProcess';
import type { CreateProcessDocumentFolder } from '../../application/CreateProcessDocumentFolder';
import type { DeleteProcessDocument } from '../../application/DeleteProcessDocument';
import type { DeleteProcessDocumentFolder } from '../../application/DeleteProcessDocumentFolder';
import type { DeleteRecordAttachment } from '../../application/DeleteRecordAttachment';
import type { RecordListing } from '../../application/DocumentDrive';
import type { DocumentIntegrity } from '../../application/DocumentIntegrity';
import type { DownloadProcessDocument } from '../../application/DownloadProcessDocument';
import type { GetDocumentFolderConstraints } from '../../application/GetDocumentFolderConstraints';
import type { DocumentDeletionVersions } from '../../application/DocumentDeletionVersions';
import type { GetProcessDocumentFolderDeleteSummary } from '../../application/GetProcessDocumentFolderDeleteSummary';
import type { ListProcessDocuments } from '../../application/ListProcessDocuments';
import type { ManageDocumentFolderPatterns } from '../../application/ManageDocumentFolderPatterns';
import type { PreviewDocument } from '../../application/PreviewDocument';
import type { ReadCatalogFolderSizes } from '../../application/ReadCatalogFolderSizes';
import type { ReadCompanyFileCatalog } from '../../application/ReadCompanyFileCatalog';
import type { ReadDocumentAccessJournal } from '../../application/ReadDocumentAccessJournal';
import type { ReadPermitCatalog } from '../../application/ReadPermitCatalog';
import type { RenameProcessDocumentEntry } from '../../application/RenameProcessDocumentEntry';
import type { SaveDocumentAccessChanges } from '../../application/SaveDocumentAccessChanges';
import type { SearchCatalogDocuments } from '../../application/SearchCatalogDocuments';
import type { SetDocumentFolderAccess } from '../../application/SetDocumentFolderAccess';
import type { UploadProcessDocuments } from '../../application/UploadProcessDocuments';

export interface ProcessDocumentsActions {
  permitRecord?: RecordListing;
  list: ListProcessDocuments;
  deletionVersions: DocumentDeletionVersions;
  integrity: DocumentIntegrity;
  permitCatalog: ReadPermitCatalog;
  companyFileCatalog: ReadCompanyFileCatalog;
  catalogSizes: ReadCatalogFolderSizes;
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
