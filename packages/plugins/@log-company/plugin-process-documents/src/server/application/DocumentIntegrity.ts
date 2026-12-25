/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { FileIssue, IntegrityFinding, IntegrityPage } from '../../contracts/documentIntegrity';
import { ProcessDocumentsError } from '../domain/documents/DocumentErrors';
import { assertRecordMatchesScope, documentScopeLockKey } from '../domain/documents/DocumentScope';
import type { DocumentScopeService } from './DocumentScopeService';
import type { SharedProcessDocuments } from './SharedProcessDocuments';
import type { UploadedDocumentFile } from './UploadProcessDocuments';
import { integrityPageSize, type DocumentJournal } from './ports/DocumentJournal';
import { sharedDocumentKey, type DocumentShare, type SharedDocumentFile } from './ports/DocumentShare';
import type { DocumentActor, ProcessDocumentsRepository, TransactionContext } from './ports/ProcessDocumentsRepository';

type IntegrityStorage = Pick<DocumentShare, 'store'> & {
  inspect(path: readonly string[]): Promise<FileIssue | SharedDocumentFile>;
};

type Repair = { kind: 'restore'; file: UploadedDocumentFile } | { kind: 'forget' };

function conflict(): never {
  throw new ProcessDocumentsError('DOCUMENT_ACCESS_CONFLICT', 'Состояние документа изменилось. Повторите проверку.');
}

export class DocumentIntegrity {
  constructor(
    private readonly repository: ProcessDocumentsRepository,
    private readonly scopes: DocumentScopeService,
    private readonly journal: DocumentJournal,
    private readonly storage: IntegrityStorage,
    private readonly fingerprint: (value: string) => string,
    private readonly shared?: SharedProcessDocuments,
  ) {}

  assertAdmin(actor: DocumentActor) {
    if (!actor.isRoot || !actor.userId) {
      throw new ProcessDocumentsError('DOCUMENT_ACCESS_DENIED', 'Проверка документов доступна только администратору.');
    }
  }

  history(actor: DocumentActor, before?: string) {
    this.assertAdmin(actor);
    return this.journal.history(before);
  }

  private online() {
    if (!this.shared) throw new ProcessDocumentsError('DOCUMENT_SHARE_UNAVAILABLE', 'Режим SMB отключён.');
    return this.shared;
  }

  async scan(actor: DocumentActor, after?: string, documentId?: string): Promise<IntegrityPage> {
    this.assertAdmin(actor);
    const shared = this.online();
    const ids = documentId ? [documentId] : await this.journal.sharedIds(after);
    const issues: IntegrityFinding[] = [];
    let checked = 0;
    for (const id of ids.slice(0, integrityPageSize)) {
      try {
        const issue = await this.repository.withTransaction(async (tx) => {
          const { current, scope, finding } = await this.check(id, actor, tx);
          const kind = finding?.reason ?? 'returned';
          if (kind === 'missingFile' || kind === 'missingFolder' || kind === 'returned') {
            await shared.record(scope, actor, [{ kind, target: 'file', targetId: id, title: current.title }], tx);
          }
          return finding;
        });
        if (issue) issues.push(issue);
      } catch (error) {
        if (!(error instanceof ProcessDocumentsError)) throw error;
        if (documentId && error.code === 'DOCUMENT_NOT_FOUND') throw error;
        if (
          ![
            'FOLDER_NOT_FOUND',
            'FOLDER_CYCLE',
            'CROSS_SCOPE_FOLDER',
            'DOCUMENT_NOT_FOUND',
            'OWNER_NOT_FOUND',
            'SHIPMENT_NOT_FOUND',
            'INVALID_DOCUMENT_SCOPE',
            'INVALID_DOCUMENT_NAME',
            'DOCUMENT_NAME_CONFLICT',
            'DOCUMENT_ACCESS_CONFLICT',
            'DOCUMENT_ACCESS_DENIED',
            'SHIPMENT_ACCESS_DENIED',
            'DRAFT_ACCESS_DENIED',
          ].includes(error.code)
        )
          throw error;
        issues.push({ id, title: '', owner: '', folders: [], size: 0, reason: 'invalidRecord' });
      }
      checked++;
    }
    return { checked, issues, ...(ids.length > checked && { next: ids[checked - 1] }) };
  }

  private async check(id: string, actor: DocumentActor, tx: TransactionContext) {
    const shared = this.online();
    const target = await this.scopes.requireDocument(id, tx);
    const scope = await this.scopes.resolveForDocument(target, null, 'read', actor, tx);
    await this.repository.lockDocumentScope(scope, tx);
    const current = await this.scopes.requireDocument(id, tx);
    assertRecordMatchesScope(current, scope);
    await this.scopes.resolveForDocument(current, null, 'read', actor, tx);
    if (!shared.supports(scope) || current.storageKey !== sharedDocumentKey(id)) conflict();
    const folders = (await this.scopes.getBreadcrumbs(current.folderId, scope, tx)).map((folder) => folder.title);
    const path = [...shared.ownerPath(scope), ...folders, current.title];
    const result = await this.storage.inspect(path).catch((error: unknown) => {
      if (error instanceof ProcessDocumentsError && error.code === 'DOCUMENT_SHARE_ACCESS_DENIED')
        return 'denied' as const;
      if (error instanceof ProcessDocumentsError && error.code === 'DOCUMENT_SHARE_UNAVAILABLE')
        return 'offline' as const;
      throw error;
    });
    let finding: IntegrityFinding | undefined;
    if (typeof result === 'string') {
      finding = {
        id,
        owner: documentScopeLockKey(scope),
        folders: scope.mode === 'company' ? [...shared.ownerPath(scope).slice(2), ...folders] : folders,
        title: current.title,
        size: current.fileSize,
        reason: result,
      };
      if (result === 'missingFile' || result === 'missingFolder') {
        try {
          await this.scopes.resolveForDocument(current, null, 'delete', actor, tx);
          await this.scopes.resolveForDocument(current, null, 'write', actor, tx);
          finding.version = this.fingerprint(JSON.stringify([finding, current.folderId, current.updatedAt, scope]));
        } catch (error) {
          if (
            !(error instanceof ProcessDocumentsError) ||
            !['DOCUMENT_ACCESS_DENIED', 'SHIPMENT_ACCESS_DENIED'].includes(error.code)
          )
            throw error;
        }
      }
    }
    return { current, scope, finding, path };
  }

  async repair(actor: DocumentActor, id: string, version: string, action: Repair) {
    this.assertAdmin(actor);
    const shared = this.online();
    await shared.edit(async (tx, record) => {
      const { current, scope, finding, path } = await this.check(id, actor, tx);
      if (!version || !finding?.version || version !== finding.version) conflict();
      if (action.kind === 'restore') {
        if (action.file.originalName !== current.title || action.file.size !== current.fileSize) {
          throw new ProcessDocumentsError(
            'INVALID_UPLOAD',
            'Имя и размер копии должны совпадать с исходным документом.',
          );
        }
        // Only explicit recovery may recreate missing parents. The adapter never replaces an existing file.
        const rollback = await this.storage.store(path, action.file.path, async () => true);
        record({ rollback, commit: async () => undefined });
        const restored = await this.storage.inspect(path);
        if (typeof restored === 'string' || restored.size !== current.fileSize || restored.title !== current.title)
          conflict();
        await this.repository.updateDocumentMetadata(
          id,
          { title: current.title, updatedAt: restored.updatedAt, mimeType: restored.mimeType, fileSize: restored.size },
          tx,
          actor.userId,
        );
      } else {
        // Never call remove here. A file returned by an external client must survive a stale request.
        if ((await this.storage.inspect(path)) !== finding.reason) conflict();
        await this.repository.deleteDocument(id, tx);
      }
      await shared.record(
        scope,
        actor,
        [
          {
            kind: action.kind === 'restore' ? 'restored' : 'forgotten',
            target: 'file',
            targetId: id,
            title: current.title,
          },
        ],
        tx,
      );
    });
  }
}
