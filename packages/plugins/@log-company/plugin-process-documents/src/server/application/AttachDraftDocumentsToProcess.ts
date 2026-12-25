/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { ProcessDocumentsError } from '../domain/documents/DocumentErrors';
import type { DocumentSectionAccess } from './DocumentSectionAccess';
import type { FolderPatternAccess } from './FolderPatternAccess';
import { allowsFolderOperation } from '../domain/documents/FolderAccess';
import { folderPatternKey } from '../domain/documents/FolderPattern';
import { actorsByRole } from './documentRoleAccess';
import type {
  DocumentActor,
  DocumentFolderRecord,
  ProcessDocumentsRepository,
  TransactionContext,
} from './ports/ProcessDocumentsRepository';

export interface AttachDraftDocumentsToProcessInput {
  draftToken: string | null;
  shipmentId: string | null;
  actorId: string | null;
  isRoot: boolean;
  companyId?: string | null;
  roles?: readonly string[];
  transaction?: TransactionContext;
}

export class AttachDraftDocumentsToProcess {
  constructor(
    private readonly repository: ProcessDocumentsRepository,
    private readonly sectionAccess?: DocumentSectionAccess,
    private readonly folderPatterns?: FolderPatternAccess,
  ) {}

  async execute(input: AttachDraftDocumentsToProcessInput): Promise<void> {
    if (!input.draftToken || !input.shipmentId) {
      return;
    }
    const { draftToken, shipmentId } = input;
    const draft = { mode: 'draft', draftToken } as const;
    const destination = { mode: 'shipment', shipmentId } as const;
    const attach = async (transaction: TransactionContext) => {
      await this.repository.lockDocumentScope(draft, transaction);
      await this.repository.lockDocumentScope(destination, transaction);
      if (!input.isRoot) {
        if (
          !input.actorId ||
          (await this.repository.draftHasRecordsOwnedByOther(draftToken, input.actorId, transaction))
        ) {
          throw new ProcessDocumentsError(
            'DRAFT_ACCESS_DENIED',
            'Нет прав для переноса черновых документов в поставку.',
          );
        }
        const actor = { userId: input.actorId, isRoot: false, roles: input.roles, authorizationContext: null };
        const folders = await this.repository.listDraftFolders(draftToken, transaction);
        const writers: DocumentActor[] = [];
        for (const candidate of actorsByRole(actor)) {
          if (
            !this.sectionAccess ||
            (await this.sectionAccess.allowsVed(
              { shipmentId },
              input.companyId ?? null,
              'write',
              candidate,
              transaction,
            ))
          ) {
            writers.push(candidate);
          }
        }
        if (!writers.length) {
          if (!folders.length && !(await this.repository.listDocuments(draft, null, transaction)).length) return;
          throw new ProcessDocumentsError(
            'DOCUMENT_ACCESS_DENIED',
            'У вас нет права загружать документы в разделе ВЭД.',
          );
        }
        if (this.folderPatterns && folders.length) {
          const branches = this.draftFolderPaths(folders);
          const policies = await this.folderPatterns.read(
            destination,
            branches.map(({ path }) => path),
            transaction,
          );
          const allowed = new Map<string | null, DocumentActor[]>([[null, writers]]);
          for (const { folder, path } of branches) {
            const rules = policies.get(folderPatternKey(destination, path));
            const candidates = allowed
              .get(folder.parentFolderId)
              ?.filter(
                (candidate) =>
                  allowsFolderOperation(folder.grants, 'write', candidate) &&
                  (!rules || allowsFolderOperation({ rules }, 'write', candidate)),
              );
            if (!candidates?.length) {
              throw new ProcessDocumentsError(
                'DOCUMENT_ACCESS_DENIED',
                'Нет права на загрузку в одну из папок поставки.',
              );
            }
            allowed.set(folder.id, candidates);
          }
        }
      }
      await this.repository.attachDraftToShipment(draftToken, shipmentId, transaction, input.actorId);
    };
    if (input.transaction) await attach(input.transaction);
    else await this.repository.withTransaction(attach);
  }

  private draftFolderPaths(folders: DocumentFolderRecord[]) {
    const children = new Map<string | null, DocumentFolderRecord[]>();
    for (const folder of folders) {
      const siblings = children.get(folder.parentFolderId);
      if (siblings) siblings.push(folder);
      else children.set(folder.parentFolderId, [folder]);
    }
    const stack = (children.get(null) ?? []).map((folder) => ({ folder, path: [folder.title] }));
    const paths: typeof stack = [];
    while (stack.length) {
      const entry = stack.pop();
      if (!entry) break;
      paths.push(entry);
      for (const child of children.get(entry.folder.id) ?? []) {
        stack.push({ folder: child, path: [...entry.path, child.title] });
      }
    }
    if (paths.length !== folders.length)
      throw new ProcessDocumentsError('CROSS_SCOPE_FOLDER', 'Неверная структура папок в черновике.');
    return paths;
  }
}
