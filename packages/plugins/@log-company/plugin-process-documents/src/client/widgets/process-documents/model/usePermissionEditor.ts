/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { useEffect, useRef, useState } from 'react';
import {
  defaultDocumentSectionRights,
  type DocumentAccessRule,
  type DocumentAccessChange,
  type DocumentFolderDto,
  type DocumentIdentifier,
  type DocumentSection,
  type FolderAccess,
  type FolderAccessConstraint,
  type FolderPatternAccessResponse,
} from '../../../../contracts/processDocuments';
import { getDocumentErrorText, type ProcessDocumentsApi } from '../../../entities/process-document';
import { folderAccessRules, folderAccessValue, type PermissionValues } from './permissionMatrix';

export type PermissionTarget =
  | { type: 'section'; section: DocumentSection; companyId?: DocumentIdentifier }
  | {
      type: 'folder';
      folder: DocumentFolderDto;
      companyId?: DocumentIdentifier;
      virtualParentId?: DocumentIdentifier | null;
    }
  | { type: 'pattern'; folder: DocumentFolderDto };
export function targetKey(target: PermissionTarget) {
  return target.type === 'section'
    ? 'section:' + (target.companyId ?? '*') + ':' + target.section
    : target.type + ':' + target.folder.id;
}
type Entry = PermissionValues & { target: PermissionTarget; pattern?: FolderPatternAccessResponse };
type LocalSave = (access: FolderAccess | null) => Promise<void>;

async function loadEntry(api: ProcessDocumentsApi, target: PermissionTarget): Promise<Entry> {
  if (target.type === 'section') {
    const data = await api.sectionAccess(target.section, target.companyId);
    return { ...data, target, defaultAllow: defaultDocumentSectionRights(target.section) };
  }
  if (target.type === 'pattern') {
    const pattern = await api.folderPatternAccess(target.folder.id);
    return { target, rules: pattern.rules, pattern, constraints: pattern.constraints };
  }
  const { id, grants } = target.folder;
  const virtual = String(id).startsWith('virtual-folder:');
  const constraints = await api.folderConstraints(
    virtual ? target.virtualParentId ?? null : id,
    target.companyId,
    virtual ? 'corporate' : undefined,
  );
  return {
    target,
    rules: folderAccessRules(grants),
    constraints,
    defaultAllow: !Array.isArray(grants) && grants?.defaultAllow !== false,
  };
}

export function usePermissionEditor(api: ProcessDocumentsApi, targets: PermissionTarget[], saveVirtual?: LocalSave) {
  const [entries, setEntries] = useState<Record<string, Entry>>({});
  const [drafts, setDrafts] = useState<Record<string, DocumentAccessRule[]>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saveError, setSaveError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const savingNow = useRef(false);
  const loaded = useRef(new Set<string>());
  const inFlight = useRef(0);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    for (const target of targets) {
      const key = targetKey(target);
      if (loaded.current.has(key)) continue;
      if (inFlight.current >= 4) break;
      inFlight.current++;
      loaded.current.add(key);
      loadEntry(api, target)
        .then((entry) => {
          inFlight.current--;
          if (mounted.current) setEntries((old) => ({ ...old, [key]: entry }));
        })
        .catch((reason) => {
          inFlight.current--;
          if (mounted.current)
            setErrors((old) => ({ ...old, [key]: getDocumentErrorText(reason, 'Не удалось загрузить права папки.') }));
        });
    }
  }, [api, targets]);
  function retry(key: string) {
    loaded.current.delete(key);
    setErrors((old) => {
      const next = { ...old };
      delete next[key];
      return next;
    });
  }
  function change(key: string, rules: DocumentAccessRule[]) {
    setDrafts((old) => {
      const next = { ...old, [key]: rules };
      if (JSON.stringify(rules) === JSON.stringify(entries[key].rules)) delete next[key];
      return next;
    });
  }
  function committed(key: string) {
    const current = entries[key];
    const rules = drafts[key];
    const target = current.target;
    const updated =
      target.type === 'folder'
        ? { ...target, folder: { ...target.folder, grants: folderAccessValue(target.folder.grants, rules) } }
        : target;
    setEntries((old) => ({ ...old, [key]: { ...current, target: updated, rules } }));
    setDrafts((old) => {
      const next = { ...old };
      delete next[key];
      return next;
    });
  }
  async function save(afterSave: () => void | Promise<void>) {
    if (savingNow.current || !Object.keys(drafts).length) return;
    savingNow.current = true;
    setSaving(true);
    setSaveError(undefined);
    try {
      const keys = Object.keys(drafts);
      const changes: Exclude<DocumentAccessChange, { kind: 'ved' }>[] = keys.map((id) => {
        const { target, rules, pattern } = entries[id];
        if (target.type === 'section')
          return {
            kind: 'section',
            section: target.section,
            companyId: target.companyId,
            rules: drafts[id],
            expectedRules: rules,
          };
        if (target.type === 'folder')
          return {
            kind: 'folder',
            folderId: target.folder.id,
            grants: folderAccessValue(target.folder.grants, drafts[id]),
            expectedGrants: target.folder.grants ?? null,
          };
        if (!pattern) throw new Error('Обновите список совпадений.');
        return {
          kind: 'pattern',
          folderId: target.folder.id,
          key: pattern.key,
          rules: drafts[id],
          expectedRules: rules,
        };
      });
      const first = changes[0];
      if (changes.length > 1) {
        await api.saveAccessChanges(changes);
      } else if (first.kind === 'section') {
        await api.setSectionAccess(first.section, first.companyId, first.rules, first.expectedRules);
      } else if (first.kind === 'pattern') {
        if (first.folderId == null) throw new Error('Папка не найдена.');
        await api.setFolderPatternAccess(first.folderId, first.key, first.rules, first.expectedRules);
      } else if (String(first.folderId).startsWith('virtual-folder:')) {
        if (!saveVirtual) throw new Error('Папка не найдена.');
        await saveVirtual(first.grants);
      } else {
        await api.setFolderAccess(first.folderId, first.grants, first.expectedGrants);
      }
      keys.forEach(committed);
      await afterSave();
    } catch (reason) {
      setSaveError(getDocumentErrorText(reason, 'Не удалось сохранить права.'));
    } finally {
      savingNow.current = false;
      if (mounted.current) setSaving(false);
    }
  }
  const values = (key: string) => {
    const entry = entries[key];
    if (!entry) return undefined;
    const constraints = entry.constraints?.flatMap<FolderAccessConstraint>((constraint) => {
      if (constraint.type !== 'folder') return [constraint];
      const local = constraint.folderId !== undefined ? 'folder:' + constraint.folderId : undefined;
      const pattern =
        constraint.patternKey && Object.keys(drafts).find((id) => entries[id]?.pattern?.key === constraint.patternKey);
      const target = local ? entries[local]?.target : undefined;
      if (local && drafts[local] && target?.type === 'folder') {
        const grants = folderAccessValue(target.folder.grants, drafts[local]);
        return grants ? [{ ...constraint, grants }] : [];
      }
      return pattern ? [{ ...constraint, grants: { rules: drafts[pattern] } }] : [constraint];
    });
    const target = entry.target;
    if (target.type === 'section' && target.companyId != null) {
      const common = drafts[targetKey({ type: 'section', section: target.section })] ?? entry.inherited ?? [];
      return {
        ...entry,
        inherited: common,
        rules: drafts[key] ?? entry.rules,
        constraints: [{ type: 'folder' as const, title: 'Типовые права для всех компаний', grants: { rules: common } }],
      };
    }
    const shared = target.type === 'folder' ? drafts['pattern:' + target.folder.id] : undefined;
    if (shared) constraints?.push({ type: 'folder', title: 'Однотипные папки', grants: { rules: shared } });
    return { ...entry, constraints, rules: drafts[key] ?? entry.rules };
  };
  return { values, entries, errors, retry, change, save, saveError, saving, dirty: !!Object.keys(drafts).length };
}
