/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { DocumentEvent, DocumentEventPage } from '../../../contracts/documentIntegrity';
import type { TransactionContext } from './ProcessDocumentsRepository';

export type DocumentChange = Pick<DocumentEvent, 'kind' | 'target' | 'targetId' | 'title' | 'nextTitle'>;

export interface DocumentJournal {
  record(owner: string, actorId: string, changes: readonly DocumentChange[], tx: TransactionContext): Promise<void>;
  history(before?: string): Promise<DocumentEventPage>;
  sharedIds(after?: string): Promise<string[]>;
}

export const integrityPageSize = 25;
