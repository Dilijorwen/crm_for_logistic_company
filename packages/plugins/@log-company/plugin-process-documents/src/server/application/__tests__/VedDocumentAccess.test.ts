/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { expect, it, vi } from 'vitest';
import { allowsVedOperation, type VedLink } from '../../../contracts/documentPermissions';
import type { DocumentAccessRule, DocumentRights, VedRuleTarget } from '../../../contracts/processDocuments';
import { DocumentSectionAccess } from '../DocumentSectionAccess';
import { ReadCompanyFileCatalog } from '../ReadCompanyFileCatalog';
import { parseAccessChange } from '../../interfaces/http/documentAccessInput';
import type { ProcessCatalogRow } from '../ProcessCatalog';

const actor = { userId: '4', roles: ['manager'], isRoot: false, authorizationContext: {} };
const rule = (rights: DocumentRights, subject = 'manager'): DocumentAccessRule => ({ kind: 'role', subject, rights });
const empty = { common: [], local: [] };
const card: VedLink = { processNumber: 1, runId: '10', shipmentId: '20' };
const second = { ...card, runId: '11' };

it('открывает только явно назначенный процесс, сохраняет ограничения старых правил и разделяет операции', () => {
  const targets = new Map<VedRuleTarget, DocumentAccessRule[]>([
    ['process:1', [rule({ read: true, download: true, write: false })]],
  ]);
  expect(allowsVedOperation(empty, [card], targets, 'read', actor)).toBe(true);
  expect(allowsVedOperation(empty, [card], targets, 'download', actor)).toBe(true);
  expect(allowsVedOperation(empty, [card], targets, 'write', actor)).toBe(false);
  expect(allowsVedOperation(empty, [{ ...card, processNumber: 2 }], targets, 'read', actor)).toBe(false);
  expect(allowsVedOperation(empty, [{ ...card, processNumber: null }], targets, 'read', actor)).toBe(false);
  const deny = [rule({ read: false })];
  for (const policy of [
    { ...empty, common: deny },
    { ...empty, local: deny },
    { ...empty, allFiles: { common: deny, local: [] } },
    { ...empty, allFiles: { common: [], local: deny } },
  ])
    expect(allowsVedOperation(policy, [card], targets, 'read', actor)).toBe(false);
  targets.delete('process:1');
  targets.set('shipment:20', [rule({ read: true })]);
  expect(allowsVedOperation(empty, [card], targets, 'read', actor)).toBe(false);
});

it('проверяет все ТС общей ДТ одной ролью и учитывает личные исключения', () => {
  const policy = { common: [rule({ read: true }), rule({ read: true }, 'clerk')], local: [] };
  const targets = new Map<VedRuleTarget, DocumentAccessRule[]>([
    ['run:10', [rule({ read: false }, 'clerk')]],
    ['run:11', [rule({ read: false })]],
  ]);
  const multiple = { ...actor, roles: ['manager', 'clerk'] };
  expect(allowsVedOperation(policy, [card], targets, 'read', multiple)).toBe(true);
  expect(allowsVedOperation(policy, [second], targets, 'read', multiple)).toBe(true);
  expect(allowsVedOperation(policy, [card, second], targets, 'read', multiple)).toBe(false);
  const runRules = targets.get('run:11');
  if (!runRules) throw new Error('В тесте отсутствуют правила ТС №11.');
  runRules.push({ kind: 'user', subject: actor.userId, rights: { read: true } });
  expect(allowsVedOperation(policy, [card, second], targets, 'read', multiple)).toBe(true);
  targets.set('runs', [rule({ download: false })]);
  expect(allowsVedOperation(policy, [card, second], targets, 'download', multiple)).toBe(false);
  targets.set('shipments', [rule({ read: false })]);
  expect(allowsVedOperation(policy, [card, second], targets, 'read', multiple)).toBe(false);
  expect(allowsVedOperation(policy, [{ ...card, shipmentId: null }], targets, 'read', actor)).toBe(true);
});

it('не переносит новый доступ ко всем файлам компаний в ВЭД и возвращает только ограничения текущего пути', async () => {
  const targets = new Map<VedRuleTarget, DocumentAccessRule[]>([
    ['process:1', [rule({ read: true })]],
    ['run:10', [rule({ download: false })]],
    ['shipment:42', [rule({ read: false })]],
  ]);
  const sections = new DocumentSectionAccess({
    read: async (section) => (section === 'allFiles' ? [rule({ read: true, download: true })] : []),
    readLegacyAllFiles: async () => [],
    vedTargets: async () => targets,
    vedRules: async () => ({ targets, links: [card] }),
    save: vi.fn(),
  });
  expect(await sections.allows('company', '5', 'read', actor)).toBe(true);
  expect(await sections.allows('ved', '5', 'read', actor)).toBe(false);
  expect(await sections.hasVedProcessGrant(actor)).toBe(true);
  expect(await sections.allowsVed({ shipmentId: '20' }, '5', 'read', actor)).toBe(true);
  expect(await sections.allowsVed({ shipmentId: '20' }, '5', 'download', actor)).toBe(false);
  const [constraints] = await sections.vedConstraints({ shipmentId: '20' }, ['5']);
  expect(constraints.ved?.rules.map(({ target }) => target)).toEqual(['process:1', 'run:10']);
});

it('показывает разрешённый процесс без прав на компании, скрывает общую ДТ и фильтрует старые списки до пагинации', async () => {
  const row: ProcessCatalogRow = {
    ...card,
    createdAt: '2026-01-01',
    runNumber: 10,
    registration: null,
    shipmentNumber: 20,
    cardNumber: 1,
    companyId: '5',
  };
  const rows = [
    row,
    { ...row, runId: '11', runNumber: 11 },
    { ...row, processNumber: 2, runId: '12', runNumber: 12, shipmentId: '21' },
  ];
  const targets = new Map<VedRuleTarget, DocumentAccessRule[]>([
    ['process:1', [rule({ read: true })]],
    ['run:11', [rule({ read: false })]],
  ]);
  const reader = {
    processRows: async () => rows,
    sectionRules: async () => [],
    vedTargets: async () => targets,
    list: vi.fn(async () => ({ rows: [], total: 0 })),
    orphanRunShipments: vi.fn(),
    runFolders: vi.fn(),
    open: vi.fn(),
  };
  const access = {
    readableOrphans: vi.fn(),
    catalogDownload: vi.fn(),
    sectionPermissions: vi.fn(),
    assertRunAccess: vi.fn(),
  };
  const catalog = new ReadCompanyFileCatalog(reader, access);
  const [year] = await catalog.processFolders(actor);
  const processes = year.children?.[0].children;
  if (!processes?.[0]?.items) throw new Error('В доступном процессе отсутствуют ТС.');
  expect(processes).toHaveLength(1);
  expect(processes[0].items.map((run) => run.id)).toEqual(['10']);
  expect(processes[0].items[0].cards).toBeUndefined();
  const query = { kind: 'runs' as const, companyId: '5' };
  await catalog.list(query, 1, actor);
  expect(reader.list).toHaveBeenCalledWith(query, 1, expect.objectContaining({ ownerIds: ['10'] }));
  expect(await catalog.list({ kind: 'shipments', runId: '10' }, 1, actor)).toEqual({ rows: [], total: 0 });
  expect(reader.list).toHaveBeenCalledOnce();
});

it('принимает только идентификаторы ВЭД без постороннего контекста компании', () => {
  const change = {
    kind: 'ved',
    target: 'shipment:9007199254740993',
    rules: [rule({ download: false })],
    expectedRules: [],
  };
  expect(parseAccessChange(change)).toEqual(change);
  for (const target of [
    'run:0',
    'shipment:01',
    'process:1:2',
    'process:1.1',
    'process:2147483648',
    'unknown:1',
    'legacy:../1',
  ])
    expect(() => parseAccessChange({ ...change, target })).toThrow();
  expect(() => parseAccessChange({ ...change, companyId: '5' })).toThrow();
});
