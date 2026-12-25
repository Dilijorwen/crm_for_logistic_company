/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import {
  companyRequestFolderTitle,
  companyRequestFolderTypes,
  contractStatusSection,
  documentPatternSections,
  documentSectionPath,
  isDocumentSubsection,
  subsectionTitles,
  isCompanyRequestFolder,
  normalizeFolderPatternTitle,
  type DocumentAccessJournal,
  type DocumentAccessRule,
  type DocumentPatternOwner,
  type DocumentSection,
  type VedRuleTarget,
} from '../../../../contracts/processDocuments';
import { addVedScopes, attachVedFolder, vehicles, declarations, previousRules, vedKey, vedPaths } from './vedJournal';
import { folderAccessRules } from './permissionMatrix';

export const sectionTitles = {
  allFiles: 'Все файлы всех компаний',
  ved: 'ВЭД',
  permits: 'Разрешительные документы',
  contracts: 'Контракты',
  requests: companyRequestFolderTitle,
  corporate: companyRequestFolderTypes.our_companies,
  company: 'Документы компании (прежнее правило)',
  ...subsectionTitles,
} satisfies Record<DocumentSection, string>;

export type JournalArea = 'companies' | 'ved';

type Pattern = DocumentAccessJournal['patterns'][number];
type Folder = DocumentAccessJournal['folders'][number];
export type JournalPlace = {
  id: string;
  area: JournalArea;
  processId?: string;
  paths?: string[][];
  path: string[];
  companyIds: string[];
  rules: DocumentAccessRule[];
} & (
  | { kind: 'section'; section: DocumentSection }
  | { kind: 'folder'; folder: Folder; pattern: Pattern }
  | { kind: 'pattern'; pattern: Pattern }
  | { kind: 'ved'; target: VedRuleTarget; retired?: boolean }
);
export type JournalDrafts = Record<string, DocumentAccessRule[]>;

export function sectionId(section: DocumentSection, companyId?: string | null) {
  return 'section:' + (companyId ?? '*') + ':' + section;
}

export function subjectId(recipient: Pick<DocumentAccessRule, 'kind' | 'subject'>) {
  return recipient.kind + ':' + recipient.subject;
}

function sectionPath(section: DocumentSection) {
  if (isDocumentSubsection(section)) return documentSectionPath(section).map((key) => sectionTitles[key]);
  return section === 'corporate' ? [sectionTitles.requests, sectionTitles.corporate] : [sectionTitles[section]];
}

function patternPath(pattern: Pattern, folder?: Folder) {
  const { owner } = pattern;
  const path = folder ? [...pattern.path.slice(0, -1), folder.title] : pattern.path;
  const ownerName = folder?.ownerTitle;
  const roots: Record<DocumentPatternOwner, string[]> = {
    company: [],
    corporate: sectionPath('corporate'),
    permits: sectionPath('permits'),
    contract: [
      sectionTitles.contracts,
      ...(folder?.contractActive == null ? [] : [sectionTitles[contractStatusSection(folder.contractActive)]]),
      ...(ownerName ? [ownerName] : []),
      'Доп. соглашение',
    ],
    run: ownerName ? ['Без процесса', ownerName] : [vehicles],
    shipment: ownerName ? ['Без процесса', ownerName] : [vehicles, declarations],
    cargo: ['Карго', ...(ownerName ? [ownerName] : [])],
  };
  if (owner !== 'company' || !isCompanyRequestFolder(path[0] ?? '')) return [...roots[owner], ...path];
  const layers = documentPatternSections(owner, path);
  const title = sectionPath(layers[layers.length - 1]);
  // Older folders can have an additional, independent restriction on the physical directory.
  return path.length === title.length
    ? [...title, 'Ограничения сохранённой папки']
    : [...title, ...path.slice(title.length)];
}

export function buildJournal(snapshot: DocumentAccessJournal) {
  const companies = new Map(snapshot.companies.map(({ id, title }) => [id, title]));
  const sections = new Map(snapshot.sections.map((entry) => [sectionId(entry.section, entry.companyId), entry.rules]));
  const places = new Map<string, JournalPlace>();
  const requestFolders = new Map<string, string[]>();
  const singleFolders = new Map<string, { companyId: string; placeId: string }>();
  for (const companyId of [undefined, ...companies.keys()]) {
    for (const section of Object.keys(sectionTitles) as DocumentSection[]) {
      const id = sectionId(section, companyId);
      const isVed = section === 'ved';
      if (isVed && companyId && !sections.has(id)) continue;
      let path = sectionPath(section);
      if (section === 'allFiles' || isVed) path = ['Все папки'];
      if (isVed && companyId) path = [previousRules, 'ВЭД', companies.get(companyId) ?? 'Компания №' + companyId];
      places.set(id, {
        id,
        area: isVed ? 'ved' : 'companies',
        kind: 'section',
        section,
        path,
        companyIds: companyId ? [companyId] : [],
        rules: sections.get(id) ?? [],
      });
    }
  }
  const ved = addVedScopes(places, companies, snapshot.ved);
  const coverage = new Map<string, Set<string>>();
  const patterns = new Map(snapshot.patterns.map((pattern) => [pattern.key, pattern]));
  for (const pattern of patterns.values()) {
    const id = 'pattern:' + pattern.key;
    places.set(id, {
      id,
      area: ['run', 'shipment', 'cargo'].includes(pattern.owner) ? 'ved' : 'companies',
      kind: 'pattern',
      pattern,
      path: patternPath(pattern),
      companyIds: [],
      rules: pattern.rules,
    });
  }
  for (const folder of snapshot.folders) {
    const pattern = patterns.get(folder.key);
    if (!pattern) continue;
    const id = 'folder:' + folder.id;
    const area = places.get('pattern:' + pattern.key)?.area ?? 'companies';
    if (area === 'companies') {
      const ids = coverage.get(pattern.key) ?? new Set<string>();
      folder.companyIds.forEach((id) => ids.add(id));
      coverage.set(pattern.key, ids);
    }
    if (
      area === 'companies' &&
      pattern.matchCount === 1 &&
      folder.companyIds.length === 1 &&
      companies.has(folder.companyIds[0])
    ) {
      singleFolders.set(pattern.key, { companyId: folder.companyIds[0], placeId: id });
    }
    const place: JournalPlace = {
      id,
      area,
      kind: 'folder',
      folder,
      pattern,
      path: patternPath(pattern, folder),
      companyIds: folder.companyIds,
      rules: folderAccessRules(folder.grants),
    };
    if (area === 'ved') attachVedFolder(places, place);
    places.set(id, place);
    if (pattern.owner === 'company' && pattern.path.length === 1 && isCompanyRequestFolder(pattern.path[0])) {
      for (const company of folder.companyIds) {
        requestFolders.set(company, [...(requestFolders.get(company) ?? []), id]);
      }
    }
  }
  return { places, companies, requestFolders, singleFolders, coverage, ...ved };
}
export type Journal = ReturnType<typeof buildJournal>;

export type JournalBranch = {
  name: string;
  key: string;
  place?: JournalPlace;
  children: JournalBranch[];
  missingCompanies?: string[];
};

export function rootId(area: JournalArea, companyId?: string, processId?: string) {
  if (area === 'companies') return sectionId('allFiles', companyId);
  return processId ? vedKey(`process:${processId}`) : sectionId('ved');
}

export function inScope(place: JournalPlace, area: JournalArea, scopeId?: string) {
  if (place.area !== area) return false;
  if (area === 'ved') return place.processId === scopeId;
  return scopeId ? place.companyIds.includes(scopeId) : place.kind !== 'folder' && !place.companyIds.length;
}

export function journalListPlaces(journal: Journal, area: JournalArea, filter: string) {
  return Array.from(journal.places.values()).filter(
    (place) => inScope(place, area) || (filter !== 'global' && inScope(place, area, filter)),
  );
}

export function selectionForPlace(place: JournalPlace, filter: string) {
  const companyId =
    place.area === 'companies' ? (place.companyIds.includes(filter) ? filter : place.companyIds[0]) : undefined;
  return { placeId: place.id, companyId, processId: place.processId };
}

export function branchKey(path: string[]) {
  return JSON.stringify(path.map(normalizeFolderPatternTitle));
}

export function journalTree(journal: Journal, companyId?: string, area: JournalArea = 'companies', processId?: string) {
  const roots: JournalBranch[] = [];
  const nodes = new Map<string, JournalBranch>();
  const root = journal.places.get(rootId(area, companyId, processId));
  function insert(place: JournalPlace, path: string[]) {
    let branch = roots;
    for (let index = 0; index < path.length; index++) {
      const name = path[index];
      const key = branchKey(path.slice(0, index + 1));
      let node = nodes.get(key);
      if (!node) {
        node = { key, name, children: [] };
        nodes.set(key, node);
        branch.push(node);
      }
      if (index === path.length - 1) {
        if (node.place && node.place.id !== place.id) {
          node = {
            key: place.id,
            name: name + ' · ' + (place.kind === 'folder' ? place.folder.id : 'папка'),
            children: [],
          };
          branch.push(node);
        }
        node.place = place;
        if (place.kind === 'pattern' && area === 'companies') {
          const present = journal.coverage.get(place.pattern.key);
          if (present?.size) {
            const missing = Array.from(journal.companies)
              .filter(([id]) => !present.has(id))
              .map(([, label]) => label);
            if (missing.length) node.missingCompanies = missing;
          }
        }
      }
      branch = node.children;
    }
  }
  for (const place of journal.places.values()) {
    if (place === root || !inScope(place, area, area === 'ved' ? processId : companyId)) continue;
    if (place.kind === 'section' && place.section === 'company' && !place.rules.length) continue;
    if (
      (place.kind === 'pattern' || place.kind === 'folder') &&
      !place.rules.length &&
      place.pattern.owner === 'company' &&
      isCompanyRequestFolder(place.pattern.path[0]) &&
      place.path.length > place.pattern.path.length
    )
      continue;
    for (const path of vedPaths(place)) insert(place, path);
  }
  return root ? [{ name: root.path[0], key: root.id, place: root, children: roots }] : roots;
}
