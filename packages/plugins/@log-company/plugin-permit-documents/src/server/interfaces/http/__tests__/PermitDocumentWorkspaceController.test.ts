/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Context, Next } from '@nocobase/actions';
import type { Plugin } from '@nocobase/server';
import { describe, expect, it, vi } from 'vitest';
import { PermitDocumentWorkspaceController } from '../PermitDocumentWorkspaceController';

function fixture(overrides: Record<string, unknown> = {}) {
  const repository = { moveWorkspaceSection: vi.fn().mockResolvedValue(true) };
  type ActionHandler = (context: Context, next: Next) => Promise<void>;
  const handlers = new Map<string, ActionHandler>();
  const acl = {
    getAvailableAction: vi.fn().mockReturnValue({ options: { aliases: ['sync'] } }),
    setAvailableAction: vi.fn(),
  };
  const plugin = {
    app: {
      acl,
      resourceManager: {
        getResource: () => ({ addAction: (name: string, handler: ActionHandler) => handlers.set(name, handler) }),
      },
    },
  } as unknown as Plugin;
  new PermitDocumentWorkspaceController(plugin, repository).register();
  const context = {
    action: { params: { filterByTk: '15', values: { section: 'archived' } } },
    state: { currentUser: { id: '98' } },
    can: vi.fn().mockReturnValue({ params: { filter: { company_id: '157' } } }),
    get: () => '+10:00',
    throw(status: number, message: string): never {
      throw Object.assign(new Error(message), { status });
    },
    ...overrides,
  } as unknown as Context;
  const next = vi.fn(async () => {});
  const move = handlers.get('moveWorkspaceSection');
  if (!move) throw new Error('Missing workspace move action.');
  return { acl, repository, context, next, run: () => move(context, next) };
}

describe('move permit document between workspace sections', () => {
  it('inherits native update permissions and forwards the role record filter', async () => {
    const { acl, repository, context, next, run } = fixture();
    await run();
    expect(acl.setAvailableAction).toHaveBeenCalledWith('update', { aliases: ['sync', 'moveWorkspaceSection'] });
    expect(context.can).toHaveBeenCalledWith({ resource: 'permit_documents', action: 'update' });
    expect(repository.moveWorkspaceSection).toHaveBeenCalledWith('15', 'archived', { company_id: '157' });
    expect(context.body).toEqual({ section: 'archived', manual: true });
    expect(next).toHaveBeenCalledOnce();
  });

  it.each([
    { overrides: { state: {} }, status: 401 },
    { overrides: { can: () => null }, status: 403 },
    { overrides: { action: { params: { filterByTk: '15', values: { section: 'resumed' } } } }, status: 422 },
    { overrides: { action: { params: { filterByTk: 'invalid' } } }, status: 400 },
  ])('rejects unauthorized or malformed moves with $status', async ({ overrides, status }) => {
    const { repository, run } = fixture(overrides);
    await expect(run()).rejects.toMatchObject({ status });
    expect(repository.moveWorkspaceSection).not.toHaveBeenCalled();
  });

  it('returns the same response for missing records and records excluded by the role filter', async () => {
    const { repository, next, run } = fixture();
    repository.moveWorkspaceSection.mockResolvedValue(false);
    await expect(run()).rejects.toMatchObject({ status: 404 });
    expect(next).not.toHaveBeenCalled();
  });
});
