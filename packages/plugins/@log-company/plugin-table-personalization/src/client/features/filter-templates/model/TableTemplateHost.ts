/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { TableBlockModel } from '@nocobase/client';
import type { TableIdentity } from '../../../../shared/contracts';
import type { FilterTemplate, SavedFilter, TableTemplateSnapshot } from '../../../../shared/filterTemplates';
import type { FilterTemplatesController } from './FilterTemplatesController';

export interface TableTemplateHost {
  readonly templates: FilterTemplatesController;
  getPersonalizationIdentity(): TableIdentity;
  getPersonalizationOwner(): string;
  getTemplateColor?(template: FilterTemplate): string | undefined;
  getTemplateFilterModel(): TableBlockModel;
  getAppliedFilter(): SavedFilter;
  hasTemplateViewChanges(template: FilterTemplate): boolean;
  captureTemplateSnapshot(filter?: SavedFilter): Promise<TableTemplateSnapshot>;
  previewTemplateFilter(filter?: SavedFilter): Promise<void>;
  applyTemplateFilter(filter: SavedFilter): Promise<boolean>;
  applyTableTemplate(template?: FilterTemplate): Promise<boolean>;
  isTemplateOperationBlocked(): boolean;
}
