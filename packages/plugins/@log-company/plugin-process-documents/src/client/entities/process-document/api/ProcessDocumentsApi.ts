/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import {
  MAX_DOCUMENT_UPLOAD_ENTRIES,
  companyRequestFolderTitle,
  companyRequestFolderTypes,
  documentRights,
  isCompanyRequestFolder,
  isDocumentDeletionVersion,
  isVedRuleTarget,
} from '../../../../contracts/processDocuments';
import type {
  DocumentIdentifier,
  DocumentRequestScope,
  DocumentsListResponse,
  FolderDeleteSummary,
  FolderAccess,
  FolderAccessConstraint,
  FolderPatternAccessResponse,
  LocalFolderAccessChange,
  DocumentAccessRule,
  DocumentAccessChange,
  DocumentAccessJournal,
  VedAccessJournal,
  DocumentSection,
  SectionAccessResponse,
  SectionPermissions,
  CompanyRequestFolderName,
} from '../../../../contracts/processDocuments';
import type { CatalogSearchRequest, CatalogSearchResponse } from '../../../../contracts/documentCatalog';
import type { IntegrityPage, DocumentEventPage, UnavailableFile } from '../../../../contracts/documentIntegrity';
import { appendDocumentFiles, type SelectedDocument } from './FormDocumentDraftsApi';

export interface ProcessDocumentsTransport {
  request(config: { url: string; method: 'post'; data: unknown; signal?: AbortSignal }): Promise<unknown>;
}

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function responseData(response: unknown): Record<string, unknown> {
  const outer = record(response);
  const data = outer.data;
  return record(record(data).data ?? data ?? response);
}

function isDocument(value: unknown): value is DocumentsListResponse['folders'][number] {
  const item = record(value);
  return (typeof item.id === 'string' || typeof item.id === 'number') && typeof item.title === 'string';
}

function isRuleList(value: unknown): value is DocumentAccessRule[] {
  return (
    Array.isArray(value) &&
    value.every((item) => {
      const { kind, subject, rights } = record(item);
      if ((kind !== 'role' && kind !== 'user') || typeof subject !== 'string') return false;
      if (!rights || typeof rights !== 'object' || Array.isArray(rights)) return false;
      const permissions = record(rights);
      return documentRights.every((key) => permissions[key] === undefined || typeof permissions[key] === 'boolean');
    })
  );
}

function isVedRules(value: unknown): value is VedAccessJournal['rules'] {
  return (
    Array.isArray(value) &&
    value.every((item) => {
      const { target, rules } = record(item);
      return isVedRuleTarget(target) && isRuleList(rules);
    })
  );
}

function isVedLink(item: unknown) {
  const { processNumber, runId, shipmentId } = record(item);
  return (
    (processNumber === null || Number.isSafeInteger(processNumber)) &&
    (runId === null || typeof runId === 'string') &&
    (shipmentId === null || typeof shipmentId === 'string')
  );
}

function isVedAccessJournal(value: unknown): value is VedAccessJournal {
  const { rows, rules, legacyAllFiles } = record(value);
  return (
    Array.isArray(rows) &&
    rows.every((item) => {
      const { runTitle, shipmentTitle, companyId } = record(item);
      return (
        isVedLink(item) &&
        [runTitle, shipmentTitle, companyId].every((field) => field === null || typeof field === 'string')
      );
    }) &&
    isVedRules(rules) &&
    Array.isArray(legacyAllFiles) &&
    legacyAllFiles.every((item) => {
      const entry = record(item);
      return (entry.companyId === null || typeof entry.companyId === 'string') && isRuleList(entry.rules);
    })
  );
}

function deletionVersionFields(deletionVersion: unknown) {
  if (deletionVersion === undefined) return {};
  if (!isDocumentDeletionVersion(deletionVersion)) {
    throw new Error('Не удалось проверить версию документа. Откройте форму заново.');
  }
  return { deletionVersion };
}

export class ProcessDocumentsApi {
  constructor(private readonly transport: ProcessDocumentsTransport) {}

  async search(request: CatalogSearchRequest, signal?: AbortSignal): Promise<CatalogSearchResponse> {
    const response = await this.transport.request({
      url: 'processDocuments:search',
      method: 'post',
      data: request,
      signal,
    });
    const { data: rows, meta } = record(record(response).data);
    const { next } = record(meta);
    if (!Array.isArray(rows) || (next !== undefined && typeof next !== 'string')) {
      throw new Error('Сервер вернул некорректные результаты поиска.');
    }
    return { rows, next: typeof next === 'string' ? next : undefined };
  }

  async list(scope: DocumentRequestScope, folderId: DocumentIdentifier | null): Promise<DocumentsListResponse> {
    const data = responseData(await this.request('list', { ...scope, folderId }));
    if (
      !Array.isArray(data.breadcrumbs) ||
      !data.breadcrumbs.every(isDocument) ||
      !Array.isArray(data.folders) ||
      !data.folders.every(isDocument) ||
      !Array.isArray(data.files) ||
      !data.files.every(isDocument) ||
      typeof record(data.permissions).canWrite !== 'boolean' ||
      typeof record(data.permissions).canDelete !== 'boolean'
    )
      throw new Error('Сервер вернул некорректный список документов');
    const emptyRequestFolders = data.emptyRequestFolders;
    const standardFolders: CompanyRequestFolderName[] = [
      companyRequestFolderTitle,
      ...Object.values(companyRequestFolderTypes),
    ];
    return {
      ...(isDocument(data.currentFolder) ? { currentFolder: data.currentFolder } : {}),
      breadcrumbs: data.breadcrumbs,
      folders: data.folders,
      ...(data.orderSizes !== undefined && {
        orderSizes: Object.fromEntries(
          Object.entries(record(data.orderSizes)).filter(
            (pair): pair is [string, number] =>
              typeof pair[1] === 'number' && Number.isSafeInteger(pair[1]) && pair[1] >= 0,
          ),
        ),
      }),
      files: data.files,
      ...((data.storageIssue === 'disabled' ||
        data.storageIssue === 'offline' ||
        data.storageIssue === 'denied' ||
        data.storageIssue === 'missingFolder') && { storageIssue: data.storageIssue }),
      ...(Array.isArray(data.unavailableFiles) && {
        unavailableFiles: data.unavailableFiles.filter(
          (file): file is UnavailableFile =>
            isDocument(file) &&
            typeof file.id === 'string' &&
            'reason' in file &&
            typeof file.reason === 'string' &&
            ['missingFile', 'missingFolder', 'unreadable'].includes(file.reason),
        ),
      }),
      ...(Array.isArray(emptyRequestFolders) && {
        emptyRequestFolders: standardFolders.filter((name) => emptyRequestFolders.includes(name)),
      }),
      ...(data.virtualFolderWrite !== undefined && {
        virtualFolderWrite: Object.fromEntries(
          standardFolders.flatMap((name) => {
            const value = record(data.virtualFolderWrite)[name];
            return typeof value === 'boolean' ? [[name, value]] : [];
          }),
        ),
      }),
      permissions: {
        canWrite: record(data.permissions).canWrite === true,
        canDelete: record(data.permissions).canDelete === true,
        ...(record(data.permissions).canRename === true ? { canRename: true } : {}),
        ...(record(data.permissions).canManageAccess === true ? { canManageAccess: true } : {}),
      },
    };
  }

  async checkIntegrity(query: { after?: string; documentId?: string }, signal?: AbortSignal): Promise<IntegrityPage> {
    const data = responseData(
      await this.transport.request({ url: 'processDocuments:checkIntegrity', method: 'post', data: query, signal }),
    );
    if (
      typeof data.checked !== 'number' ||
      !Array.isArray(data.issues) ||
      (data.next !== undefined && (typeof data.next !== 'string' || data.next === query.after))
    ) {
      throw new Error('Не удалось получить результаты проверки документов.');
    }
    return { checked: data.checked, issues: data.issues, next: typeof data.next === 'string' ? data.next : undefined };
  }

  async documentEvents(before?: string): Promise<DocumentEventPage> {
    const data = responseData(await this.request('documentEvents', { before }));
    if (!Array.isArray(data.events)) throw new Error('Не удалось получить журнал документов.');
    return { events: data.events, next: typeof data.next === 'string' ? data.next : undefined };
  }

  async restoreMissing(documentId: string, version: string, file: File) {
    const data = new FormData();
    data.append('documentId', documentId);
    data.append('version', version);
    appendDocumentFiles(data, [{ file, name: file.name }]);
    await this.request('restoreMissing', data);
  }

  async forgetMissing(documentId: string, version: string) {
    await this.request('forgetMissing', { documentId, version, confirm: true });
  }

  async upload(
    scope: DocumentRequestScope,
    folderId: DocumentIdentifier | null,
    files: readonly File[],
  ): Promise<void> {
    return this.uploadSelected(
      scope,
      folderId,
      files.map((file) => ({ file, name: file.webkitRelativePath || file.name })),
    );
  }

  async uploadSelected(
    scope: DocumentRequestScope,
    folderId: DocumentIdentifier | null,
    files: readonly SelectedDocument[],
    emptyFolders: readonly string[] = [],
  ) {
    if (!files.length && !emptyFolders.length) return;
    if (files.length + emptyFolders.length > MAX_DOCUMENT_UPLOAD_ENTRIES) {
      return this.uploadBatches(scope, folderId, files, emptyFolders);
    }
    const data = new FormData();
    for (const [key, value] of Object.entries(scope)) {
      if (value !== undefined) data.append(key, String(value));
    }
    if (folderId !== null) data.append('folderId', String(folderId));
    if (emptyFolders.length) data.append('emptyFolders', JSON.stringify(emptyFolders));
    appendDocumentFiles(data, files);
    await this.request('uploadFiles', data);
  }

  private async uploadBatches(
    scope: DocumentRequestScope,
    folderId: DocumentIdentifier | null,
    files: readonly SelectedDocument[],
    emptyFolders: readonly string[],
  ): Promise<void> {
    // Reuse the server-assigned folder ID across chunks, including when a name was deduplicated.
    const parents = new Map<string, DocumentIdentifier>();
    const batches = new Map<DocumentIdentifier | null, SelectedDocument[]>();
    let completed = 0;
    const ensure = async (path: string[]) => {
      let parent = folderId;
      let key = '';
      for (const name of path) {
        key += '/' + name;
        let id = parents.get(key);
        if (id === undefined) {
          const created = await this.createFolder(scope, parent, name);
          if (!created) throw new Error('Сервер не подтвердил создание папки.');
          id = created.id;
          parents.set(key, id);
        }
        parent = id;
      }
      return parent;
    };
    try {
      for (const path of emptyFolders) await ensure(path.split('/'));
      for (const item of files) {
        const path = item.name.split('/');
        const name = path.pop();
        if (!name) throw new Error('Проверьте имя файла.');
        const parent = await ensure(path);
        const group = batches.get(parent) ?? [];
        group.push({ file: item.file, name });
        batches.set(parent, group);
      }
      for (const [parent, group] of batches) {
        for (let i = 0; i < group.length; i += MAX_DOCUMENT_UPLOAD_ENTRIES) {
          const batch = group.slice(i, i + MAX_DOCUMENT_UPLOAD_ENTRIES);
          await this.uploadSelected(scope, parent, batch);
          completed += batch.length;
        }
      }
    } catch (cause) {
      if (!parents.size && !completed) throw cause;
      throw new Error(
        `Загрузка прервана. Сохранено файлов ${completed} из ${files.length}, папок ${parents.size}. Обновите список перед повтором.`,
      );
    }
  }

  async createFolder(scope: DocumentRequestScope, parentFolderId: DocumentIdentifier | null, title: string) {
    const data = responseData(await this.request('createFolder', { ...scope, parentFolderId, title }));
    return isDocument(data) ? data : undefined;
  }

  async ensureRequestFolder(
    scope: DocumentRequestScope,
    parent: DocumentIdentifier | null,
    path: readonly CompanyRequestFolderName[],
  ): Promise<DocumentIdentifier | null> {
    let folderId = parent;
    for (const name of path) {
      const { folders } = await this.list(scope, folderId);
      const folder =
        folders.find(({ title }) =>
          name === companyRequestFolderTitle ? isCompanyRequestFolder(title) : title === name,
        ) ?? (await this.createFolder(scope, folderId, name));
      if (!folder) throw new Error('Сервер не вернул созданную папку.');
      folderId = folder.id;
    }
    return folderId;
  }

  async folderConstraints(
    folderId: DocumentIdentifier | null,
    companyId?: DocumentIdentifier,
    virtualFolder?: 'corporate',
  ): Promise<FolderAccessConstraint[]> {
    const data = responseData(await this.request('getFolderConstraints', { folderId, companyId, virtualFolder }));
    if (!Array.isArray(data.constraints)) throw new Error('Сервер не вернул унаследованные права.');
    return data.constraints;
  }

  async folderPatternAccess(folderId: DocumentIdentifier): Promise<FolderPatternAccessResponse> {
    const data = responseData(await this.request('getFolderPatternAccess', { folderId }));
    const { key, ownerLabel, path, matches, matchCount, rules, constraints } = data;
    if (
      typeof key !== 'string' ||
      typeof ownerLabel !== 'string' ||
      !Array.isArray(path) ||
      !path.every((s) => typeof s === 'string') ||
      !Array.isArray(matches) ||
      !matches.every((s) => typeof s === 'string') ||
      typeof matchCount !== 'number' ||
      !Array.isArray(rules) ||
      !Array.isArray(constraints)
    )
      throw new Error('Сервер не вернул общее правило папок.');
    return { key, ownerLabel, path, matches, matchCount, rules, constraints };
  }

  async listCompanyFolderPatterns(): Promise<Array<{ id: string; title: string }>> {
    const { folders } = responseData(await this.request('listCompanyFolderPatterns', {}));
    if (!Array.isArray(folders) || !folders.every(isDocument)) throw new Error('Сервер не вернул папки компаний.');
    return folders.map(({ id, title }) => ({ id: String(id), title }));
  }

  async saveAccessChanges(changes: DocumentAccessChange[]) {
    await this.request('saveAccessChanges', { changes });
  }

  async accessJournal(): Promise<DocumentAccessJournal> {
    const { companies, sections, patterns, folders, ved } = responseData(await this.request('accessJournal', {}));
    if (
      !Array.isArray(companies) ||
      !companies.every(isDocument) ||
      !Array.isArray(sections) ||
      !sections.every((entry) => Array.isArray(record(entry).rules)) ||
      !Array.isArray(patterns) ||
      !patterns.every(
        (pattern) =>
          typeof record(pattern).key === 'string' &&
          Array.isArray(pattern.rules) &&
          Array.isArray(pattern.path) &&
          pattern.path.every((part: unknown) => typeof part === 'string'),
      ) ||
      !Array.isArray(folders) ||
      !folders.every(
        (folder) =>
          isDocument(folder) && typeof record(folder).key === 'string' && Array.isArray(record(folder).companyIds),
      )
    )
      throw new Error('Сервер вернул некорректный журнал правил.');
    const journal: DocumentAccessJournal = {
      companies: companies.map(({ id, title }) => ({ id: String(id), title })),
      sections,
      patterns,
      folders,
    };
    if (ved !== undefined) {
      if (!isVedAccessJournal(ved)) throw new Error('Сервер вернул некорректный журнал правил ВЭД.');
      journal.ved = ved;
    }
    return journal;
  }

  async setFolderPatternAccess(
    folderId: DocumentIdentifier,
    key: string,
    rules: DocumentAccessRule[],
    expectedRules: DocumentAccessRule[],
    local?: LocalFolderAccessChange,
  ) {
    await this.request('setFolderPatternAccess', { folderId, key, rules, expectedRules, local });
  }

  async setFolderAccess(
    folderId: DocumentIdentifier,
    grants: FolderAccess | null,
    expectedGrants?: FolderAccess | null,
  ) {
    await this.request('setFolderAccess', { folderId, grants, expectedGrants });
  }

  async renameEntry(kind: 'file' | 'folder', id: DocumentIdentifier, title: string, draftToken?: string) {
    await this.request('renameEntry', { kind, id, title, draftToken });
  }

  async sectionPermissions(companyId?: DocumentIdentifier): Promise<SectionPermissions> {
    const data = responseData(await this.request('sectionPermissions', { companyId }));
    if (!data.sections || typeof data.sections !== 'object') throw new Error('Сервер не вернул права на документы.');
    return {
      ...(typeof data.accessRevision === 'string' && { accessRevision: data.accessRevision }),
      sections: data.sections as SectionPermissions['sections'],
      canManageAccess: data.canManageAccess === true,
    };
  }

  async sectionAccess(section: DocumentSection, companyId?: DocumentIdentifier): Promise<SectionAccessResponse> {
    const data = responseData(await this.request('getSectionAccess', { section, companyId }));
    if (!Array.isArray(data.rules) || !Array.isArray(data.inherited))
      throw new Error('Сервер не вернул правила доступа.');
    const result: SectionAccessResponse = { rules: data.rules, inherited: data.inherited };
    if (data.allFiles != null) {
      const { common, local } = record(data.allFiles);
      if (!Array.isArray(common) || !Array.isArray(local)) throw new Error('Сервер не вернул правила всех файлов.');
      result.allFiles = { common, local };
    }
    if (data.ved !== undefined) {
      const { links, rules } = record(data.ved);
      if (!Array.isArray(links) || !links.every(isVedLink) || !isVedRules(rules))
        throw new Error('Сервер вернул некорректные правила ВЭД.');
      result.ved = { links, rules };
    }
    return result;
  }

  async setSectionAccess(
    section: DocumentSection,
    companyId: DocumentIdentifier | undefined,
    rules: DocumentAccessRule[],
    expectedRules?: DocumentAccessRule[],
  ) {
    await this.request('setSectionAccess', { section, companyId, rules, expectedRules });
  }

  async deleteFile(documentId: DocumentIdentifier, draftToken?: string, deletionVersion?: string): Promise<void> {
    await this.request('deleteFile', { documentId, draftToken, ...deletionVersionFields(deletionVersion) });
  }

  async folderDeleteSummary(folderId: DocumentIdentifier, draftToken?: string): Promise<FolderDeleteSummary> {
    const data = responseData(await this.request('folderDeleteSummary', { folderId, draftToken }));
    if (
      typeof data.folders !== 'number' ||
      typeof data.files !== 'number' ||
      !Number.isSafeInteger(data.folders) ||
      !Number.isSafeInteger(data.files) ||
      data.folders < 0 ||
      data.files < 0
    ) {
      throw new Error('Сервер вернул некорректное содержимое папки');
    }
    return {
      folders: data.folders,
      files: data.files,
      ...(typeof data.title === 'string' && data.title && { title: data.title }),
      ...deletionVersionFields(data.deletionVersion),
    };
  }

  async deleteFolder(folderId: DocumentIdentifier, draftToken?: string, deletionVersion?: string): Promise<void> {
    await this.request('deleteFolder', { folderId, draftToken, ...deletionVersionFields(deletionVersion) });
  }

  private request(action: string, data: unknown): Promise<unknown> {
    return this.transport.request({ url: `processDocuments:${action}`, method: 'post', data });
  }
}
