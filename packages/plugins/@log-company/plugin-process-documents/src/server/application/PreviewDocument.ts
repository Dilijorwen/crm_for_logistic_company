/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { ProtectedPreview } from '../../contracts/protectedPreview';
import type { DownloadProcessDocument, DownloadProcessDocumentInput } from './DownloadProcessDocument';
import type { ReadCompanyFileCatalog } from './ReadCompanyFileCatalog';
import type { ReadPermitCatalog } from './ReadPermitCatalog';
import type { DocumentActor, TransactionContext } from './ports/ProcessDocumentsRepository';

type RecordSource = {
  collection: 'our_companies' | 'contracts' | 'permit_documents';
  recordId: string;
  attachmentId: string;
};
export type PreviewSource =
  | Pick<DownloadProcessDocumentInput, 'documentId' | 'draftToken'>
  | (RecordSource & { companyId?: string });
type FileContent = { filename: string; content: unknown };

export class PreviewDocument {
  constructor(
    private readonly files: Pick<DownloadProcessDocument, 'execute'>,
    private readonly contracts: Pick<ReadCompanyFileCatalog, 'open'>,
    private readonly permits: Pick<ReadPermitCatalog, 'open'>,
    private readonly readRecord: (
      source: RecordSource,
      actor: DocumentActor,
      operation?: 'read' | 'download',
      tx?: TransactionContext,
    ) => Promise<FileContent>,
    private readonly render: (file: FileContent) => Promise<ProtectedPreview>,
  ) {}

  async execute(source: PreviewSource, actor: DocumentActor) {
    return this.render(await this.open(source, actor));
  }

  async open(
    source: PreviewSource,
    actor: DocumentActor,
    operation: 'read' | 'download' = 'read',
    tx?: TransactionContext,
  ) {
    if ('documentId' in source) return this.files.execute({ ...source, actor, operation });
    const { companyId, recordId, attachmentId, collection } = source;
    if (companyId && collection === 'contracts')
      return this.contracts.open(companyId, recordId, attachmentId, actor, operation, tx);
    if (companyId && collection === 'permit_documents')
      return this.permits.open(companyId, recordId, attachmentId, actor, operation, tx);
    return this.readRecord(source, actor, operation, tx);
  }
}
