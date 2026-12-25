/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { FolderAccess } from '../../../contracts/processDocuments';
import type { DocumentScope } from '../../domain/documents/DocumentScope';
import type { PermitSection } from '../ReadPermitCatalog';

export type SizeGroup =
  | { mode: 'run' | 'shipment' | 'cargo'; ids: string[] }
  | { mode: 'company'; companyId: string; areas: string[] }
  | Extract<DocumentScope, { mode: 'draft' }>;

export interface FolderBytes {
  owner: string;
  id: string | null;
  parent: string | null;
  title: string;
  grants: FolderAccess | null;
  bytes: number;
}

export interface FolderSizeReader {
  read(group: SizeGroup): Promise<FolderBytes[]>;
  shipmentsWithCargo(ids: string[]): Promise<string[]>;
  attachments(
    companyId: string,
    collection: 'contracts' | 'permit_documents',
  ): Promise<{ id: string; active: boolean; bytes: number; permitSection?: PermitSection }[]>;
}
