/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { expect, it } from 'vitest';
import type {
  DocumentAccessJournal,
  DocumentAccessRule,
  DocumentRights,
} from '../../../../../contracts/processDocuments';
import { buildJournal, sectionId, type JournalDrafts } from '../permissionJournal';
import { journalPermissions, prepareJournalChanges } from '../journalPermissions';
import { isChecked, isEditable, togglePermission } from '../permissionMatrix';
import { vedKey } from '../vedJournal';

const recipient = { kind: 'role' as const, subject: 'manager', roles: ['manager'], title: 'Менеджер' };
const role = (rights: DocumentRights): DocumentAccessRule[] => [{ kind: 'role', subject: 'manager', rights }];
function catalog(legacy = false) {
  const snapshot: DocumentAccessJournal = {
    companies: [{ id: '4', title: 'Альфа' }],
    sections: [],
    folders: [],
    patterns: [],
    ved: {
      rows: ['1', '2'].map((runId) => ({
        runId,
        runTitle: 'ТС ' + runId,
        processNumber: 9,
        shipmentId: '8',
        shipmentTitle: 'ДТ 8',
        companyId: '4',
      })),
      rules: [{ target: 'run:99', rules: role({ read: false }) }],
      legacyAllFiles: legacy ? [{ companyId: null, rules: role({ read: true, download: true }) }] : [],
    },
  };
  const journal = buildJournal(snapshot);
  const drafts: JournalDrafts = {};
  function permissions(key: string) {
    const place = journal.places.get(key);
    if (!place) throw new Error(key);
    return journalPermissions(journal, place, drafts);
  }
  return { journal, drafts, permissions };
}

it('назначает просмотр одному процессу и не разрешает вложениям расширять доступ', () => {
  const { journal, drafts, permissions } = catalog();
  const process = vedKey('process:9');
  drafts[sectionId('allFiles')] = role({ read: true, write: true });
  expect(isChecked(permissions(process), recipient, 'read')).toBe(false);
  drafts[process] = togglePermission(permissions(process), [recipient], 'read', true);
  expect(isChecked(permissions(vedKey('run:1')), recipient, 'read')).toBe(true);
  expect(isEditable(permissions(vedKey('shipment:8')), recipient, 'write')).toBe(false);
  expect(isChecked(permissions(process), recipient, 'download')).toBe(false);
  expect(isEditable(permissions(process), recipient, 'download')).toBe(true);
  expect(prepareJournalChanges(journal, drafts)[1]).toEqual({
    kind: 'ved',
    target: 'process:9',
    expectedRules: [],
    rules: role({ read: true, write: false, download: false }),
  });
  drafts[sectionId('ved')] = role({ read: true, download: false });
  expect(isEditable(permissions(process), recipient, 'download')).toBe(false);
  expect(isEditable(permissions(process), recipient, 'delete')).toBe(false);
  drafts[sectionId('ved')] = role({ read: false });
  expect(isEditable(permissions(process), recipient, 'read')).toBe(false);
});

it('связанная ДТ наследует ограничения обоих ТС, её собственные запреты не блокируют ТС', () => {
  const { drafts, permissions } = catalog(true);
  const dt = vedKey('shipment:8');
  drafts[sectionId('allFiles')] = role({ read: false });
  expect(isChecked(permissions(dt), recipient, 'download')).toBe(true);
  drafts[vedKey('run:2')] = role({ download: false });
  expect(isChecked(permissions(dt), recipient, 'download')).toBe(false);
  expect(isEditable(permissions(dt), recipient, 'download')).toBe(false);
  drafts[dt] = role({ read: false });
  expect(isChecked(permissions(vedKey('run:1')), recipient, 'read')).toBe(true);
  delete drafts[dt];
  drafts[vedKey('legacy:all')] = [];
  expect(isChecked(permissions(dt), recipient, 'read')).toBe(false);
});

it('показывает сохранившееся правило удалённого ТС для очистки без воссоздания ТС', () => {
  const { journal } = catalog();
  const id = vedKey('run:99');
  expect(journal.places.get(id)).toMatchObject({ retired: true, path: ['Прежние правила', 'Вне каталога', 'ТС №99'] });
  expect(prepareJournalChanges(journal, { [id]: [] })).toEqual([
    { kind: 'ved', target: 'run:99', expectedRules: role({ read: false }), rules: [] },
  ]);
});
