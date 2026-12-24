/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { documentStorageOwnerPath } from './documentStorageOwnerPath';
import type { SharedProcessDocuments } from './SharedProcessDocuments';
import { isSharedDocumentKey, type SharedEntryChange } from './ports/DocumentShare';
import { ProcessDocumentsError } from '../domain/documents/DocumentErrors';
import type { DocumentScope } from '../domain/documents/DocumentScope';
import type { DocumentStorage } from './ports/DocumentStorage';
import type { ProcessDocumentsRepository, TransactionContext } from './ports/ProcessDocumentsRepository';

type RemovalOwner = Extract<DocumentScope, { mode: 'shipment' | 'run' | 'cargo' }>;
export type DeleteProcessDocumentsForProcessInput = (
  | { shipmentId: string }
  | { runId: string }
  | { cargoOrderId: string }
) & {
  transaction?: TransactionContext;
  deferWorkspaceRemoval?: (prepare: () => Promise<SharedEntryChange | null>) => void;
};

export class DeleteProcessDocumentsForProcess {
  constructor(
    private readonly repository: ProcessDocumentsRepository,
    private readonly storage: DocumentStorage,
    private readonly shared?: Pick<SharedProcessDocuments, 'prepareOwnerRemoval'>,
  ) {}

  async execute(input: DeleteProcessDocumentsForProcessInput): Promise<void> {
    const owner: RemovalOwner =
      'cargoOrderId' in input
        ? { mode: 'cargo', cargoOrderId: input.cargoOrderId }
        : 'runId' in input
          ? { mode: 'run', runId: input.runId }
          : { mode: 'shipment', shipmentId: input.shipmentId };
    if (input.transaction) return this.enqueueCleanup(owner, input.transaction, input.deferWorkspaceRemoval);
    await this.repository.withTransaction((transaction) => this.enqueueCleanup(owner, transaction));
  }

  private async enqueueCleanup(
    owner: RemovalOwner,
    transaction: TransactionContext,
    defer?: DeleteProcessDocumentsForProcessInput['deferWorkspaceRemoval'],
  ): Promise<void> {
    await this.repository.lockDocumentScope(owner, transaction);
    const documents = await this.repository.listDocumentsByOwner(owner, transaction);
    const keys = documents.map(({ storageKey }) => storageKey).filter((key) => !isSharedDocumentKey(key));
    if (owner.mode !== 'cargo' && this.shared && typeof defer === 'function') {
      defer(await this.shared.prepareOwnerRemoval(owner, documents, transaction));
    } else if (keys.length !== documents.length) {
      throw new ProcessDocumentsError(
        'OWNER_HAS_SHARED_DOCUMENTS',
        'У записи есть файлы в сетевой папке. Сохраните нужные файлы и удалите их через блок «Документы» перед удалением записи.',
      );
    }
    const prefix = `${documentStorageOwnerPath(owner)}/`;
    await this.repository.deleteDocumentsByOwner(owner, transaction);
    await this.repository.deleteFoldersByOwner(owner, transaction);
    if (keys.length) await this.storage.enqueueDeletion(keys, transaction);
    await this.storage.enqueuePrefixDeletion(prefix, transaction);
  }
}
