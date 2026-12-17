/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { describe, expect, it } from 'vitest';
import { allowsSectionOperation } from '../DocumentAccessRules';
import { allowsFolderOperation } from '../FolderAccess';

const actor = { isRoot: false, roles: ['declarant'], userId: '12' };

describe('Права раздела документов', () => {
  it('сохраняет запрет на загрузку для роли даже при локальном разрешении сотруднику', () => {
    const common = [{ kind: 'role', subject: 'declarant', rights: { write: false } }] as const;
    expect(allowsSectionOperation(common, [], 'write', actor)).toBe(false);
    expect(allowsSectionOperation(common, [], 'read', actor)).toBe(true);
    expect(
      allowsSectionOperation(common, [{ kind: 'user', subject: '12', rights: { write: true } }], 'write', actor),
    ).toBe(false);
  });

  it('отделяет общий запрет от значения по умолчанию и учитывает общее исключение сотрудника', () => {
    const local = [{ kind: 'role', subject: 'declarant', rights: { delete: true } }] as const;
    const denied = [{ kind: 'role', subject: 'declarant', rights: { delete: false } }] as const;
    expect(allowsSectionOperation([], local, 'delete', actor, { delete: false })).toBe(true);
    expect(allowsSectionOperation(denied, local, 'delete', actor)).toBe(false);
    expect(
      allowsSectionOperation(
        [...denied, { kind: 'user', subject: actor.userId, rights: { delete: true } }],
        local,
        'delete',
        actor,
      ),
    ).toBe(true);
  });

  it('ищет роль, разрешающую операцию одновременно в типовых и местных правилах', () => {
    const common = [
      { kind: 'role', subject: 'declarant', rights: { read: false } },
      { kind: 'role', subject: 'manager', rights: { read: true } },
    ] as const;
    const local = [
      { kind: 'role', subject: 'declarant', rights: { read: true } },
      { kind: 'role', subject: 'manager', rights: { rename: false } },
    ] as const;
    const multiRole = { ...actor, roles: ['declarant', 'manager'] };
    expect(allowsSectionOperation(common, local, 'read', multiRole)).toBe(true);
    expect(allowsSectionOperation(common, local, 'rename', multiRole)).toBe(false);
  });

  it('проверяет просмотр перед изменением документов и сохраняет доступ администратора', () => {
    const scope = [{ kind: 'role', subject: 'declarant', rights: { read: false } }] as const;
    expect(allowsSectionOperation([], scope, 'write', actor)).toBe(false);
    expect(allowsSectionOperation([], scope, 'delete', { ...actor, isRoot: true })).toBe(true);
  });

  it('учитывает право активных ролей и индивидуальное исключение', () => {
    const common = [{ kind: 'role', subject: 'declarant', rights: { write: false } }] as const;
    const multiRole = { ...actor, roles: ['declarant', 'manager'] };
    expect(allowsSectionOperation(common, [], 'write', multiRole)).toBe(true);
    expect(
      allowsSectionOperation(common, [{ kind: 'user', subject: '12', rights: { write: false } }], 'write', multiRole),
    ).toBe(false);
  });
});

it('allows a role to rename without granting upload rights, and respects an explicit rename denial', () => {
  const actor = { isRoot: false, roles: ['manager'], userId: '23' };
  const shared = [{ kind: 'role' as const, subject: 'manager', rights: { write: false, rename: true } }];
  expect(allowsSectionOperation(shared, [], 'rename', actor)).toBe(true);
  expect(allowsSectionOperation(shared, [], 'write', actor)).toBe(false);
  expect(
    allowsSectionOperation(shared, [{ kind: 'user', subject: '23', rights: { rename: false } }], 'rename', actor),
  ).toBe(false);
  expect(
    allowsSectionOperation(shared, [{ kind: 'user', subject: '23', rights: { read: false } }], 'rename', actor),
  ).toBe(false);
});

it('retains the existing edit capability for a legacy folder writer', () => {
  const actor = { isRoot: false, roles: ['manager'], userId: '23' };
  expect(allowsFolderOperation([{ kind: 'role', subject: 'manager', level: 'write' }], 'rename', actor)).toBe(true);
  expect(allowsFolderOperation([{ kind: 'role', subject: 'manager', level: 'read' }], 'rename', actor)).toBe(false);
});

it('независимо проверяет загрузку и скачивание с учётом просмотра и ограничений компании', () => {
  const grant = (rights: { read: boolean; write: boolean; download: boolean }) => [
    { kind: 'role' as const, subject: 'declarant', rights },
  ];
  const upload = grant({ read: true, write: true, download: false });
  const download = grant({ read: true, write: false, download: true });
  expect(allowsSectionOperation(upload, [], 'write', actor)).toBe(true);
  expect(allowsSectionOperation(upload, download, 'download', actor)).toBe(false);
  expect(allowsSectionOperation(download, [], 'write', actor)).toBe(false);
  expect(allowsSectionOperation(download, [], 'download', actor)).toBe(true);
  expect(allowsSectionOperation(grant({ read: false, write: true, download: true }), [], 'download', actor)).toBe(
    false,
  );
  expect(allowsFolderOperation([{ kind: 'role', subject: 'declarant', level: 'read' }], 'download', actor)).toBe(true);
});
