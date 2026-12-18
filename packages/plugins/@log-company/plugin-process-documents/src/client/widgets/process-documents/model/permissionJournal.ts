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
  documentPatternSections,
  isCompanyRequestFolder,
  normalizeFolderPatternTitle,
  type DocumentAccessJournal,
  type DocumentAccessRule,
  type DocumentPatternOwner,
  type DocumentSection,
} from '../../../../contracts/processDocuments';
import { folderAccessRules } from './permissionMatrix';

export const sectionTitles = {
  allFiles: 'Все файлы всех компаний',
  ved: 'ВЭД',
  permits: 'Разрешительные документы',
  contracts: 'Контракты',
  requests: companyRequestFolderTitle,
  corporate: companyRequestFolderTypes.our_companies,
  company: 'Документы компании (прежнее правило)',
} satisfies Record<DocumentSection, string>;

type Pattern = DocumentAccessJournal['patterns'][number];
type Folder = DocumentAccessJournal['folders'][number];
export type JournalPlace = {
  id: string;
  path: string[];
  companyIds: string[];
  rules: DocumentAccessRule[];
} & (
  | { kind: 'section'; section: DocumentSection }
  | { kind: 'folder'; folder: Folder; pattern: Pattern }
  | { kind: 'pattern'; pattern: Pattern }
);
export type JournalDrafts = Record<string, DocumentAccessRule[]>;

export function sectionId(section: DocumentSection, companyId?: string | null) {
  return 'section:' + (companyId ?? '*') + ':' + section;
}

export function subjectId(recipient: Pick<DocumentAccessRule, 'kind' | 'subject'>) {
  return recipient.kind + ':' + recipient.subject;
}

function sectionPath(section: DocumentSection) {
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
    contract: [sectionTitles.contracts, ...(ownerName ? [ownerName] : []), 'Доп. соглашение'],
    run: [sectionTitles.ved, ownerName || 'Транспортные средства'],
    shipment: [sectionTitles.ved, ownerName || 'Поставки'],
    cargo: [sectionTitles.ved, 'Карго', ...(ownerName ? [ownerName] : [])],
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
      places.set(id, {
        id,
        kind: 'section',
        section,
        path:
          section === 'allFiles' && companyId
            ? [companies.get(companyId) ?? 'Все файлы компании']
            : sectionPath(section),
        companyIds: companyId ? [companyId] : [],
        rules: sections.get(id) ?? [],
      });
    }
  }
  const patterns = new Map(snapshot.patterns.map((pattern) => [pattern.key, pattern]));
  for (const pattern of patterns.values()) {
    const id = 'pattern:' + pattern.key;
    places.set(id, {
      id,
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
    if (pattern.matchCount === 1 && folder.companyIds.length === 1 && companies.has(folder.companyIds[0])) {
      singleFolders.set(pattern.key, { companyId: folder.companyIds[0], placeId: id });
    }
    places.set(id, {
      id,
      kind: 'folder',
      folder,
      pattern,
      path: patternPath(pattern, folder),
      companyIds: folder.companyIds,
      rules: folderAccessRules(folder.grants),
    });
    if (pattern.owner === 'company' && pattern.path.length === 1 && isCompanyRequestFolder(pattern.path[0])) {
      for (const company of folder.companyIds) {
        requestFolders.set(company, [...(requestFolders.get(company) ?? []), id]);
      }
    }
  }
  return { places, companies, requestFolders, singleFolders };
}
export type Journal = ReturnType<typeof buildJournal>;

export function inScope(place: JournalPlace, companyId?: string) {
  return companyId ? place.companyIds.includes(companyId) : place.kind !== 'folder' && !place.companyIds.length;
}

export type JournalBranch = { name: string; key: string; place?: JournalPlace; children: JournalBranch[] };

export function branchKey(path: string[]) {
  return JSON.stringify(path.map(normalizeFolderPatternTitle));
}

export function journalTree(journal: Journal, companyId?: string) {
  const roots: JournalBranch[] = [];
  const nodes = new Map<string, JournalBranch>();
  for (const place of journal.places.values()) {
    if (!inScope(place, companyId)) continue;
    if (place.kind === 'section' && (place.section === 'company' || place.section === 'allFiles')) continue;
    const { path } = place;
    if (
      place.kind !== 'section' &&
      !place.rules.length &&
      place.pattern.owner === 'company' &&
      isCompanyRequestFolder(place.pattern.path[0]) &&
      path.length > place.pattern.path.length
    )
      continue;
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
        if (!node.place) {
          node.name = name;
          node.place = place;
        } else
          branch.push({
            key: place.id,
            name: name + ' · ' + (place.kind === 'folder' ? place.folder.id : 'папка'),
            place,
            children: [],
          });
      }
      branch = node.children;
    }
  }
  const root = journal.places.get(sectionId('allFiles', companyId));
  return root ? [{ name: root.path[0], key: root.id, place: root, children: roots }] : roots;
}

export function placeScope(journal: Journal, place: JournalPlace) {
  if (place.companyIds.length)
    return place.companyIds.map((id) => journal.companies.get(id) ?? 'Компания №' + id).join(', ');
  if (place.kind === 'folder') return 'Без привязки к компании';
  return 'Все компании';
}
