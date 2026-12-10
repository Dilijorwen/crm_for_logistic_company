/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { describe, expect, it } from 'vitest';
import { permitDocumentWorkspaceSection } from '../PermitDocumentWorkspacePolicy';

describe('permit document workspace transitions', () => {
  it.each(['suspended', 'terminated'] as const)('archives an active document when it becomes %s', (status) => {
    expect(permitDocumentWorkspaceSection('active', false, 'valid', status)).toBe('archived');
  });

  it('archives a first successful check that reports suspension', () => {
    expect(permitDocumentWorkspaceSection('active', false, null, 'suspended')).toBe('archived');
  });

  it('resumes only a previously suspended document in the automatic archive', () => {
    expect(permitDocumentWorkspaceSection('archived', false, 'suspended', 'valid')).toBe('resumed');
    expect(permitDocumentWorkspaceSection('archived', false, 'terminated', 'valid')).toBe('archived');
    expect(permitDocumentWorkspaceSection('archived', false, null, 'valid')).toBe('archived');
    expect(permitDocumentWorkspaceSection('active', false, 'valid', 'valid')).toBe('active');
  });

  it('keeps resumed documents visible until another automatic archive or a manual move', () => {
    expect(permitDocumentWorkspaceSection('resumed', false, 'valid', 'valid')).toBe('resumed');
    expect(permitDocumentWorkspaceSection('resumed', false, 'valid', 'terminated')).toBe('archived');
  });

  it('respects manual section assignments when the document status changes', () => {
    expect(permitDocumentWorkspaceSection('active', true, 'valid', 'suspended')).toBe('active');
    expect(permitDocumentWorkspaceSection('archived', true, 'suspended', 'valid')).toBe('archived');
  });
});
