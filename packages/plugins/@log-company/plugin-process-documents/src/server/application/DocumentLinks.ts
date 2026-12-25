/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { DocumentActor, TransactionContext } from './ports/ProcessDocumentsRepository';
import type { DocumentScopeService } from './DocumentScopeService';
import type { DownloadProcessDocument } from './DownloadProcessDocument';
import type { PreviewDocument } from './PreviewDocument';
import { isSharedDocumentKey } from './ports/DocumentShare';
import type { ProtectedPreview } from '../../contracts/protectedPreview';
import { ProcessDocumentsError } from '../domain/documents/DocumentErrors';

export interface DocumentLink {
  kind: 'document' | 'contracts' | 'permit_documents' | 'our_companies';
  ownerId: string;
  fileId: string;
  companyId?: string;
}

export class DocumentLinks {
  constructor(
    private readonly scopes: Pick<DocumentScopeService, 'requireDocument' | 'resolveForDocument'>,
    private readonly files: Pick<DownloadProcessDocument, 'execute' | 'sharedVersion'>,
    private readonly metadata: Pick<PreviewDocument, 'open'>,
    private readonly preview: Pick<PreviewDocument, 'open'>,
    private readonly render: (file: { filename: string; content: unknown }) => Promise<ProtectedPreview>,
    private readonly digest: (value: string) => string,
  ) {}

  private async resolve(key: DocumentLink, actor: DocumentActor, tx?: TransactionContext) {
    const { kind, ownerId, fileId, companyId } = key;
    if (kind === 'document') {
      if (ownerId !== fileId || companyId) return;
      const file = await this.scopes.requireDocument(fileId, tx);
      if (file.draftToken) return;
      const scope = await this.scopes.resolveForDocument(file, null, 'read', actor, tx);
      if (scope.mode === 'draft') return;
      const modified = file.updatedAt ?? file.createdAt;
      const sharedVersion = isSharedDocumentKey(file.storageKey)
        ? await this.files.sharedVersion(scope, file, tx)
        : undefined;
      if (sharedVersion && sharedVersion.size !== file.fileSize) return;
      const fingerprint = this.digest(
        JSON.stringify([
          scope,
          file.id,
          file.storageKey,
          file.createdAt,
          sharedVersion ?? file.fileProperties?.contentModifiedAt,
        ]),
      );
      const archive = {
        scope,
        folderId: file.folderId,
        title: file.title,
        modified,
        size: file.fileSize,
        storageKey: file.storageKey,
        sharedVersion,
      };
      return {
        name: file.title,
        size: file.fileSize,
        fingerprint,
        authorize: () => this.scopes.resolveForDocument(file, null, 'download', actor, tx),
        open: (operation: 'read' | 'download') =>
          this.files.execute({ documentId: fileId, draftToken: null, actor, operation, archive }),
      };
    }
    const source = { collection: kind, recordId: ownerId, attachmentId: fileId, companyId };
    const meta = await this.metadata.open(source, actor, 'read', tx);
    const info = meta.content;
    if (!info || typeof info !== 'object' || !('identity' in info) || typeof info.identity !== 'string') return;
    const { identity } = info;
    const size = 'size' in info && typeof info.size === 'number' ? info.size : undefined;
    return {
      name: meta.filename,
      size,
      fingerprint: this.digest(JSON.stringify([kind, ownerId, fileId, companyId, identity])),
      authorize: () => this.metadata.open(source, actor, 'download', tx),
      open: (operation: 'read' | 'download') => this.preview.open(source, actor, operation),
    };
  }
  async describe(key: DocumentLink, actor: DocumentActor, tx?: TransactionContext) {
    const file = await this.resolve(key, actor, tx);
    if (!file) return;
    const { name, size, fingerprint } = file;
    let canDownload = false;
    try {
      await file.authorize();
      canDownload = true;
    } catch (error) {
      if (!(error instanceof ProcessDocumentsError)) throw error;
    }
    return { name, size, fingerprint, canDownload };
  }

  async download(key: DocumentLink, actor: DocumentActor, fingerprint: string) {
    const file = await this.resolve(key, actor);
    if (!file || file.fingerprint !== fingerprint) return;
    return file.open('download');
  }

  async protectedPreview(key: DocumentLink, actor: DocumentActor, fingerprint: string) {
    const file = await this.resolve(key, actor);
    if (!file || file.fingerprint !== fingerprint) return;
    return this.render(await file.open('read'));
  }
}
