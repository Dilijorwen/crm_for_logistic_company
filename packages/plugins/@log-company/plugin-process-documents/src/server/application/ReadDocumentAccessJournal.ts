/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import {
  documentPatternKey,
  type DocumentAccessJournal,
  type DocumentAccessRule,
  type DocumentPatternOwner,
} from '../../contracts/processDocuments';
import { ProcessDocumentsError } from '../domain/documents/DocumentErrors';
import { standardFolderPatterns } from '../domain/documents/FolderPattern';
import type { DocumentActor } from './ports/ProcessDocumentsRepository';

type Pattern = DocumentAccessJournal['patterns'][number];
export type JournalFolder = Omit<DocumentAccessJournal['folders'][number], 'key'> & { owner: DocumentPatternOwner };

export interface AccessJournalCatalog {
  companies(): Promise<DocumentAccessJournal['companies']>;
  folders(): Promise<JournalFolder[]>;
}

export interface AccessJournalRules {
  readJournal(patternKeys: string[]): Promise<{
    sections: DocumentAccessJournal['sections'];
    patterns: Map<string, DocumentAccessRule[]>;
  }>;
}

function sameOrigin(parent: JournalFolder, child: JournalFolder): boolean {
  return (
    child.owner === parent.owner &&
    child.ownerId === parent.ownerId &&
    (child.owner !== 'contract' || child.companyIds[0] === parent.companyIds[0])
  );
}

function indexFolders(rows: JournalFolder[]) {
  const patterns = new Map<string, Pattern>();
  const folders: DocumentAccessJournal['folders'] = [];
  for (const { owner, path } of standardFolderPatterns) {
    const key = documentPatternKey(owner, path);
    patterns.set(key, { key, owner, path, matchCount: 0, rules: [] });
  }
  const children = new Map<string | null, JournalFolder[]>();
  for (const row of rows) {
    const siblings = children.get(row.parentId) ?? [];
    siblings.push(row);
    children.set(row.parentId, siblings);
  }

  // Start only from real roots, so detached branches, cycles and cross-owner links never become editable paths.
  const queue = (children.get(null) ?? []).map((row) => ({ row, path: [row.title] }));
  for (const { row, path } of queue) {
    const { owner, ...folder } = row;
    const key = documentPatternKey(owner, path);
    const pattern = patterns.get(key) ?? { key, owner, path, folderId: folder.id, matchCount: 0, rules: [] };
    pattern.folderId ??= folder.id;
    pattern.matchCount++;
    patterns.set(key, pattern);
    folders.push({ ...folder, key });
    for (const child of children.get(folder.id) ?? []) {
      if (sameOrigin(row, child)) queue.push({ row: child, path: [...path, child.title] });
    }
  }
  return { folders, patterns };
}

export class ReadDocumentAccessJournal {
  constructor(
    private readonly catalog: AccessJournalCatalog,
    private readonly rules: AccessJournalRules,
  ) {}

  async execute(actor: DocumentActor): Promise<DocumentAccessJournal> {
    if (!actor.isRoot) {
      throw new ProcessDocumentsError('DOCUMENT_ACCESS_DENIED', 'Настройка доступа доступна администратору.');
    }
    const [companies, rows] = await Promise.all([this.catalog.companies(), this.catalog.folders()]);
    const { folders, patterns } = indexFolders(rows);
    const rules = await this.rules.readJournal([...patterns.keys()]);
    for (const pattern of patterns.values()) pattern.rules = rules.patterns.get(pattern.key) ?? [];
    return { companies, sections: rules.sections, folders, patterns: [...patterns.values()] };
  }
}
