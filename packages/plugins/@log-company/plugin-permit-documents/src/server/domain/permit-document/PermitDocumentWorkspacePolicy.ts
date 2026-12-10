/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { PermitDocumentStatus } from './PermitDocumentPolicy';

export type ManualPermitDocumentWorkspaceSection = 'active' | 'archived';
export type PermitDocumentWorkspaceSection = ManualPermitDocumentWorkspaceSection | 'resumed';

export const PERMIT_DOCUMENT_WORKSPACE_FIELDS = ['workspace_section', 'workspace_manual'] as const;

export function permitDocumentWorkspaceSection(
  section: PermitDocumentWorkspaceSection,
  manual: boolean,
  previousStatus: PermitDocumentStatus | null,
  status: PermitDocumentStatus,
): PermitDocumentWorkspaceSection {
  if (manual) return section;
  if (status === 'suspended' || status === 'terminated') return 'archived';
  if (previousStatus === 'suspended' && section === 'archived') return 'resumed';
  return section;
}
