/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import {
  contractStatusSection,
  defaultDocumentSectionRights,
  documentPatternKey,
  documentPatternSections,
  documentSectionPath,
  isDocumentSubsection,
  type DocumentAccessChange,
  type VedRuleTarget,
  type DocumentSection,
  type FolderAccessConstraint,
} from '../../../../contracts/processDocuments';
import { folderAccessValue, type PermissionValues } from './permissionMatrix';
import { folderOwnerTarget, vedKey } from './vedJournal';
import { sectionId, sectionTitles, type Journal, type JournalDrafts, type JournalPlace } from './permissionJournal';

export function journalPermissions(journal: Journal, place: JournalPlace, drafts: JournalDrafts): PermissionValues {
  const constraints: FolderAccessConstraint[] = [];
  const rules = (key: string) => drafts[key] ?? journal.places.get(key)?.rules ?? [];
  const common = (section: DocumentSection) => rules(sectionId(section));
  const companies = place.companyIds;
  const legacy = (companyId?: string) => ({
    common: rules(vedKey('legacy:all')),
    local: companyId ? rules(vedKey(`legacy:${companyId}`)) : [],
  });
  const allFilesPolicy = (companyId?: string) =>
    place.area === 'ved'
      ? legacy(companyId)
      : {
          common: common('allFiles'),
          local: companyId ? rules(sectionId('allFiles', companyId)) : [],
        };
  function parentSection(section: DocumentSection) {
    const policies = companies.length
      ? companies.map((id) => ({
          inherited: common(section),
          rules: rules(sectionId(section, id)),
          allFiles: isDocumentSubsection(section) ? undefined : allFilesPolicy(id),
        }))
      : [{ rules: common(section), inherited: [], allFiles: allFilesPolicy() }];
    const title =
      section === 'company' && !policies.some(({ inherited, rules }) => inherited.length || rules.length)
        ? journal.companies.get(companies[0]) ?? sectionTitles.allFiles
        : sectionTitles[section];
    constraints.push({ type: 'section', section, title, policies });
  }
  function parentFolder(key: string) {
    const item = journal.places.get(key);
    if (!item || item.kind === 'section') return;
    const grants = folderAccessValue(item.kind === 'folder' ? item.folder.grants : null, rules(key));
    if (grants) constraints.push({ type: 'folder', title: item.path.join(' / '), grants });
  }
  function vedParents(target?: VedRuleTarget) {
    const rows = target && journal.rowsByTarget.get(target);
    const links = target?.startsWith('run:') ? rows?.map((row) => ({ ...row, shipmentId: null })) : rows;
    if (!links?.length) {
      parentSection('ved');
      if (target !== 'runs' || place.kind !== 'ved') parentFolder(vedKey('runs'));
      if (target === 'shipments' && place.kind !== 'ved') parentFolder(vedKey('shipments'));
      return;
    }
    const ancestors = new Set<VedRuleTarget>();
    for (const { processNumber, runId, shipmentId } of links) {
      if (processNumber) ancestors.add(`process:${processNumber}`);
      if (runId) {
        ancestors.add('runs');
        ancestors.add(`run:${runId}`);
      }
      if (shipmentId) {
        ancestors.add('shipments');
        ancestors.add(`shipment:${shipmentId}`);
      }
    }
    if (place.kind === 'ved') ancestors.delete(place.target);
    const linkedCompanies = new Set(links.flatMap((link) => (link.companyId ? [link.companyId] : [])));
    const policies = Array.from(linkedCompanies.size ? linkedCompanies : [undefined], (companyId) => ({
      inherited: common('ved'),
      rules: companyId ? rules(sectionId('ved', companyId)) : [],
      allFiles: legacy(companyId),
      ved: {
        links,
        rules: Array.from(ancestors, (ancestor) => ({ target: ancestor, rules: rules(vedKey(ancestor)) })),
      },
    }));
    for (const ancestor of ancestors) parentFolder(vedKey(ancestor));
    constraints.push({ type: 'section', section: 'ved', title: sectionTitles.ved, policies });
  }
  const own = rules(place.id);
  if (place.kind === 'ved') {
    if (place.retired) return { rules: own, defaultAllow: false };
    if (place.target.startsWith('legacy:')) {
      const inherited = companies.length ? legacy().common : [];
      if (inherited.length) parentFolder(vedKey('legacy:all'));
      return { rules: own, inherited, constraints, defaultAllow: defaultDocumentSectionRights('allFiles') };
    }
    if (place.target.startsWith('process:')) {
      const inherited = common('ved');
      if (inherited.length)
        constraints.push({ type: 'folder', title: sectionTitles.ved, grants: { rules: inherited } });
      return {
        rules: own,
        inherited,
        constraints,
        allFiles: legacy(),
        processNumber: Number(place.processId),
        defaultAllow: defaultDocumentSectionRights('allFiles'),
      };
    }
    vedParents(place.target);
    return { rules: own, constraints, defaultAllow: true };
  }
  if (place.kind === 'section') {
    const { section } = place;
    const allFiles = section === 'allFiles' || isDocumentSubsection(section) ? undefined : allFilesPolicy(companies[0]);
    const inherited = companies.length ? common(section) : [];
    if (inherited.length)
      constraints.push({
        type: 'folder',
        title: section === 'allFiles' ? sectionTitles.allFiles : 'Все компании / ' + sectionTitles[section],
        grants: { rules: inherited },
      });
    documentSectionPath(section).slice(0, -1).forEach(parentSection);
    if (section === 'corporate') {
      parentFolder('pattern:' + documentPatternKey('company', [sectionTitles.requests]));
      for (const id of companies) (journal.requestFolders.get(id) ?? []).forEach(parentFolder);
    }
    return {
      rules: own,
      inherited,
      allFiles,
      constraints,
      defaultAllow: isDocumentSubsection(section) ? true : defaultDocumentSectionRights(section),
    };
  }
  const { owner, path } = place.pattern;
  if (owner === 'run' || owner === 'shipment')
    vedParents(folderOwnerTarget(place) ?? (owner === 'run' ? 'runs' : 'shipments'));
  else {
    documentPatternSections(owner, path).forEach(parentSection);
    if (owner === 'contract' && place.kind === 'folder' && place.folder.contractActive != null)
      parentSection(contractStatusSection(place.folder.contractActive));
  }
  const patternDepth = place.kind === 'folder' ? path.length : path.length - 1;
  for (let depth = 1; depth <= patternDepth; depth++) {
    parentFolder('pattern:' + documentPatternKey(owner, path.slice(0, depth)));
  }
  if (place.kind === 'folder') {
    let parentId = place.folder.parentId;
    const visited = new Set<string>();
    while (parentId && !visited.has(parentId)) {
      visited.add(parentId);
      parentFolder('folder:' + parentId);
      const parent = journal.places.get('folder:' + parentId);
      parentId = parent?.kind === 'folder' ? parent.folder.parentId : null;
    }
  }
  const grants = place.kind === 'folder' ? place.folder.grants : null;
  return { rules: own, constraints, defaultAllow: !Array.isArray(grants) && grants?.defaultAllow !== false };
}

export function prepareJournalChanges(journal: Journal, drafts: JournalDrafts): DocumentAccessChange[] {
  return Object.entries(drafts).map(([id, rules]) => {
    const place = journal.places.get(id);
    if (!place) throw new Error('В журнале нет выбранной папки. Обновите список правил.');
    const expectedRules = place.rules;
    if (place.kind === 'ved') return { kind: 'ved', target: place.target, rules, expectedRules };
    if (place.kind === 'section') {
      return { kind: 'section', section: place.section, companyId: place.companyIds[0], rules, expectedRules };
    }
    if (place.kind === 'pattern') {
      return { kind: 'pattern', key: place.pattern.key, folderId: place.pattern.folderId, rules, expectedRules };
    }
    return {
      kind: 'folder',
      folderId: place.folder.id,
      expectedGrants: place.folder.grants,
      grants: folderAccessValue(place.folder.grants, rules),
    };
  });
}
