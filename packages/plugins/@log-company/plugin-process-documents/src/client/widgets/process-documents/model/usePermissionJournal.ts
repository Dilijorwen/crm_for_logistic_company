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
  rootId,
  type JournalArea,
  sectionId,
  subjectId,
  type Journal,
  type JournalDrafts,
  type JournalPlace,
} from './permissionJournal';
import { prepareJournalChanges } from './journalPermissions';
import { usePermissionRecipientList } from './usePermissionRecipients';
import type { Recipient } from './permissionMatrix';

export type RuleSelection = { companyId?: string; processId?: string; placeId: string; who?: string };
export const groups = { roles: 'Все роли', staff: 'Все сотрудники' };
export function recipientTitle(key: string, recipients: Map<string, Recipient>) {
  if (key === 'roles' || key === 'staff') return groups[key];
  return recipients.get(key)?.title ?? (key.startsWith('role:') ? 'Роль ' : 'Сотрудник №') + key.slice(5);
}
function atRoot(area: JournalArea, filter: string): RuleSelection {
  const id = filter === 'global' ? undefined : filter;
  const companyId = area === 'companies' ? id : undefined;
  const processId = area === 'ved' ? id : undefined;
  return { companyId, processId, placeId: rootId(area, companyId, processId) };
}
function equal(first: DocumentAccessRule[], second: DocumentAccessRule[]) {
  if (first.length !== second.length) return false;
  const bySubject = new Map(second.map((rule) => [subjectId(rule), rule.rights]));
  return first.every((rule) => {
    const other = bySubject.get(subjectId(rule));
    return !!other && documentRights.every((right) => rule.rights[right] === other[right]);
  });
}

export function usePermissionJournal(
  api: ProcessDocumentsApi,
  companyId?: string,
  initialSection?: DocumentSection,
  initialArea: JournalArea = initialSection === 'ved' ? 'ved' : 'companies',
) {
  const [result, setResult] = useState<{ journal?: Journal; error?: string }>();
  const [retry, setRetry] = useState(0);
  const [area, setArea] = useState(initialArea);
  const listArea = useRef(initialArea);
  const [filters, setFilters] = useState({ companies: companyId ?? 'global', ved: 'global' });
  const filter = filters[area];
  const setFilter = (value: string) => setFilters((old) => ({ ...old, [area]: value }));
  const last = useRef<Partial<Record<JournalArea, RuleSelection>>>({});
  const [selection, select] = useState<RuleSelection | undefined>(
    initialSection &&
      (initialSection === 'ved'
        ? atRoot('ved', 'global')
        : { companyId, placeId: sectionId(initialSection, companyId) }),
  );
  const [drafts, setDrafts] = useState<JournalDrafts>({});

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
    setSaveError(undefined);
  }
  const configured = useMemo(() => {
    const ids = new Set<string>();
    if (!journal || !who) return ids;
    const applies = (rule: DocumentAccessRule) =>
      who === 'roles' ? rule.kind === 'role' : who === 'staff' ? rule.kind === 'user' : subjectId(rule) === who;
    for (const place of journal.places.values()) {
      if ((drafts[place.id] ?? place.rules).some(applies)) ids.add(place.id);
    }
    return ids;
  }, [journal, drafts, who]);

  function changeArea(next: JournalArea) {
    if (area === next) return;
    if (selection) {
      last.current[area] = selection;
      select({ ...(last.current[next] ?? atRoot(next, filters[next])), who });
    } else listArea.current = next;
    setArea(next);
  }
  function changeScope(value: string) {
    const target = atRoot(area, value);
    const current = selection && journal?.places.get(selection.placeId);
    if (area === 'companies' && current && journal) {
      if (current.kind === 'section' && current.section !== 'company') {
        target.placeId = sectionId(current.section, target.companyId);
      } else if (current.kind === 'folder' || current.kind === 'pattern') {
        const { key } = current.pattern;
        if (!target.companyId) {
          if (!journal.singleFolders.has(key)) target.placeId = 'pattern:' + key;
        } else {
          const matches = Array.from(journal.places.values()).filter(
            (place) => place.kind === 'folder' && place.pattern.key === key && place.companyIds.includes(value),
          );
          if (matches.length === 1) target.placeId = matches[0].id;
        }
      }
    }
    select({ ...target, who });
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
    area,
    listArea: listArea.current,
    changeArea,
    changeScope,
    configured,
    back: () => {
      last.current = {};
      setArea(listArea.current);
      select(undefined);
    },
    drafts,
    save,
    saving,
    saveError,
    dirty: !!Object.keys(drafts).length,
    retry: () => {
      setResult(undefined);
      setRetry((value) => value + 1);
    },
    add: () => select(atRoot(area, filter)),
  };
}

export type PermissionJournalEditor = ReturnType<typeof usePermissionJournal>;
