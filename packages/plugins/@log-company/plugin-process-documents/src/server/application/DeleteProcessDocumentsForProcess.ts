/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { documentStorageOwnerPath } from './documentStorageOwnerPath';
import { isSharedDocumentKey } from './ports/DocumentShare';
import { ProcessDocumentsError } from '../domain/documents/DocumentErrors';
import type { DocumentScope } from '../domain/documents/DocumentScope';
import type { DocumentStorage } from './ports/DocumentStorage';
import type { ProcessDocumentsRepository, TransactionContext } from './ports/ProcessDocumentsRepository';

type RemovalOwner = Extract<DocumentScope, { mode: 'shipment' | 'run' | 'cargo' }>;
export type DeleteProcessDocumentsForProcessInput = (
  | { shipmentId: string }
  | { runId: string }
  | { cargoOrderId: string }
) & { transaction?: TransactionContext };

export class DeleteProcessDocumentsForProcess {
  constructor(
    private readonly repository: ProcessDocumentsRepository,
    private readonly storage: DocumentStorage,
  ) {}

  async execute(input: DeleteProcessDocumentsForProcessInput): Promise<void> {
    const owner: RemovalOwner =
      'cargoOrderId' in input
        ? { mode: 'cargo', cargoOrderId: input.cargoOrderId }
        : 'runId' in input
          ? { mode: 'run', runId: input.runId }
          : { mode: 'shipment', shipmentId: input.shipmentId };
    if (input.transaction) return this.enqueueCleanup(owner, input.transaction);
    await this.repository.withTransaction((transaction) => this.enqueueCleanup(owner, transaction));
  }

  private async enqueueCleanup(owner: RemovalOwner, transaction: TransactionContext): Promise<void> {
    await this.repository.lockDocumentScope(owner, transaction);
    const documents = await this.repository.listDocumentsByOwner(owner, transaction);
    if (documents.some(({ storageKey }) => isSharedDocumentKey(storageKey))) {
      throw new ProcessDocumentsError(
        'OWNER_HAS_SHARED_DOCUMENTS',
        'У записи есть файлы в сетевой папке. Сохраните нужные файлы и удалите их через блок «Документы» перед удалением записи.',
      );
    }
    const prefix = `${documentStorageOwnerPath(owner)}/`;
    await this.repository.deleteDocumentsByOwner(owner, transaction);
    await this.repository.deleteFoldersByOwner(owner, transaction);
    await this.storage.enqueueDeletion(
      documents.map((document) => document.storageKey),
      transaction,
    );
    await this.storage.enqueuePrefixDeletion(prefix, transaction);
  }
}
