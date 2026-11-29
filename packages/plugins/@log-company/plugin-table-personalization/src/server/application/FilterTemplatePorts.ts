/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { TableIdentity } from '../../shared/contracts';
import type { FilterTemplate, SavedFilter } from '../../shared/filterTemplates';
import type { AuthorizedTable, PreferenceOwner } from './ports';

export interface StoredFilterTemplate extends PreferenceOwner, FilterTemplate {}

export interface AuthorizedFilterTemplateTable extends AuthorizedTable {
  canUseFilter(filter: SavedFilter): boolean;
}

export interface FilterTemplateConfiguration {
  authorize(identity: TableIdentity): Promise<AuthorizedFilterTemplateTable>;
}

export interface FilterTemplateRepository {
  list(instanceKey: string, userId: string): Promise<StoredFilterTemplate[]>;
  initialize(
    owner: PreferenceOwner,
    templates: Pick<StoredFilterTemplate, 'name' | 'filter' | 'columnSettings'>[],
  ): Promise<void>;
  create(template: Omit<StoredFilterTemplate, 'id'>): Promise<StoredFilterTemplate>;
  change(
    instanceKey: string,
    userId: string,
    id: string,
    transform: (template: StoredFilterTemplate) => StoredFilterTemplate | null,
  ): Promise<void>;
}
