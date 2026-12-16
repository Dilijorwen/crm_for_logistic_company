/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { getDocumentErrorText, type ProcessDocumentsApi } from '../../../entities/process-document';
import { documentRights, type DocumentAccessRule, type DocumentSection } from '../../../../contracts/processDocuments';
import {
  buildJournal,
  sectionId,
  subjectId,
  type Journal,
  type JournalDrafts,
  type JournalPlace,
} from './permissionJournal';
import { prepareJournalChanges } from './journalPermissions';
import { usePermissionRecipientList } from './usePermissionRecipients';
import type { Recipient } from './permissionMatrix';

export type RuleSelection = { companyId?: string; placeId: string; who?: string };
export const groups = { roles: 'Все роли', staff: 'Все сотрудники' };
export function recipientTitle(key: string, recipients: Map<string, Recipient>) {
  if (key === 'roles' || key === 'staff') return groups[key];
  return recipients.get(key)?.title ?? (key.startsWith('role:') ? 'Роль ' : 'Сотрудник №') + key.slice(5);
}
function atSection(section: DocumentSection, companyId?: string): RuleSelection {
  return { companyId, placeId: sectionId(section, companyId) };
}
function equal(first: DocumentAccessRule[], second: DocumentAccessRule[]) {
  if (first.length !== second.length) return false;
  const bySubject = new Map(second.map((rule) => [subjectId(rule), rule.rights]));
  return first.every((rule) => {
    const other = bySubject.get(subjectId(rule));
    return !!other && documentRights.every((right) => rule.rights[right] === other[right]);
  });
}

export function usePermissionJournal(api: ProcessDocumentsApi, companyId?: string, initialSection?: DocumentSection) {
  const [result, setResult] = useState<{ journal?: Journal; error?: string }>();
  const [retry, setRetry] = useState(0);
  const [filter, setFilter] = useState(companyId ?? 'everything');
  const [selection, select] = useState<RuleSelection | undefined>(
    initialSection && atSection(initialSection, companyId),
  );
  const [drafts, setDrafts] = useState<JournalDrafts>({});
  const [recent, setRecent] = useState<RuleSelection[]>([]);
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const [saveError, setSaveError] = useState<string>();
  const roles = usePermissionRecipientList('role');
  const staff = usePermissionRecipientList('user');
  const recipients = useMemo(
    () =>
      new Map([...(roles.recipients ?? []), ...(staff.recipients ?? [])].map((person) => [subjectId(person), person])),
    [roles.recipients, staff.recipients],
  );
  const journal = result?.journal;
  useEffect(() => {
    let active = true;
    api
      .accessJournal()
      .then((snapshot) => {
        if (active) setResult({ journal: buildJournal(snapshot) });
      })
      .catch((reason) => {
        if (active) setResult({ error: getDocumentErrorText(reason, 'Не удалось загрузить журнал правил.') });
      });
    return () => {
      active = false;
    };
  }, [api, retry]);

  const who = selection?.who;
  const person = who && recipients.get(who);
  const selected =
    who === 'roles' || who === 'staff'
      ? ((who === 'roles' ? roles : staff).recipients ?? []).filter(({ roles }) => !roles.includes('root'))
      : person
        ? [person]
        : [];
  function change(place: JournalPlace, rules: DocumentAccessRule[]) {
    if (!selection || !who) return;
    const updated = { ...drafts };
    if (equal(rules, place.rules)) delete updated[place.id];
    else updated[place.id] = rules;
    setDrafts(updated);
    const tabs = recent.filter((tab) => tab.placeId !== place.id || tab.who !== who);
    const keys = new Set(selected.map(subjectId));
    const affected = (rule: DocumentAccessRule) => keys.has(subjectId(rule));
    if (!equal(place.rules.filter(affected), rules.filter(affected))) tabs.push(selection);
    setRecent(tabs.filter((tab) => updated[tab.placeId]));
    setSaveError(undefined);
  }
  async function save(afterSave: () => void) {
    if (busy.current || !journal || !Object.keys(drafts).length) return;
    busy.current = true;
    setSaving(true);
    setSaveError(undefined);
    try {
      await api.saveAccessChanges(prepareJournalChanges(journal, drafts));
    } catch (reason) {
      setSaveError(getDocumentErrorText(reason, 'Не удалось сохранить права.'));
      return;
    } finally {
      busy.current = false;
      setSaving(false);
    }
    afterSave();
  }

  return {
    result,
    journal,
    filter,
    setFilter,
    selection,
    select,
    roles,
    staff,
    recipients,
    selected,
    change,
    recent,
    drafts,
    save,
    saving,
    saveError,
    dirty: !!Object.keys(drafts).length,
    retry: () => {
      setResult(undefined);
      setRetry((value) => value + 1);
    },
    add: () =>
      select(
        atSection(
          'ved',
          selection ? selection.companyId : ['everything', 'global'].includes(filter) ? undefined : filter,
        ),
      ),
  };
}

export type PermissionJournalEditor = ReturnType<typeof usePermissionJournal>;
