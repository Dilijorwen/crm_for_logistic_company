/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React from 'react';
import type { DocumentFolderDto, DocumentIdentifier } from '../../../../contracts/processDocuments';
import { draftFolderContents, type FormDocumentRemoval, type StagedDocumentBatch } from '../model/formDocumentDraft';
import type { useFormDocumentDraft } from '../model/useFormDocumentDraft';
import type { DocumentUploadTarget } from '../model/uploadSelection';
import { DocumentsList, FormDocumentListContext, type FormDocumentListValue } from './DocumentsList';

type FolderId = DocumentIdentifier | null | undefined;

interface DraftTreeOptions {
  batches: StagedDocumentBatch[];
  pendingRemovals: FormDocumentRemoval[];
  shipmentDraft: boolean;
  supportsFolders: boolean;
  stage?: ReturnType<typeof useFormDocumentDraft>['stage'];
  createFolder?: (folderId: FolderId, path: string | null, ancestors: string[]) => void;
}

// Черновая папка не имеет серверного ID. Путь до неё задаётся относительно
// последней сохранённой папки, а содержимое вычисляется только при раскрытии.
function DraftFolder({ getContext }: { getContext: () => FormDocumentListValue }) {
  return (
    <FormDocumentListContext.Provider value={getContext()}>
      <DocumentsList files={[]} />
    </FormDocumentListContext.Provider>
  );
}

export function formDraftTree(
  base: Omit<FormDocumentListValue, 'files'>,
  { batches, pendingRemovals, shipmentDraft, supportsFolders, stage, createFolder }: DraftTreeOptions,
) {
  function atFolder(
    id: FolderId,
    ancestors: string[],
    path: string[] = [],
    savedFolders: DocumentFolderDto[] = [],
  ): FormDocumentListValue {
    // Не учитываем служебные папки выше корня этого блока.
    const realPath = path.length ? ancestors.slice(-path.length) : [];
    // В формах с ID папок сервер создаёт для одноимённого импорта отдельную папку.
    // У штатных вложений папка определяется только путём.
    const localBatches = supportsFolders
      ? batches.filter((batch) => String(batch.folderId ?? '') === String(id ?? ''))
      : batches;
    const { files, folders } = draftFolderContents(localBatches, realPath, path, shipmentDraft);
    const changes = new Map<string, number>();
    const separateFolders = new Set<string>();
    for (const saved of savedFolders) {
      const match = folders.get(saved.title);
      if (!match) continue;
      changes.set(String(saved.id), match.drafts);
      if (supportsFolders) separateFolders.add(saved.title);
      else folders.delete(saved.title);
    }
    function folderChanges(folderId: DocumentIdentifier) {
      const key = 'folder:' + folderId;
      let drafts = supportsFolders ? 0 : changes.get(String(folderId)) ?? 0;
      for (const batch of batches) {
        if (batch.folderId != null && batch.ancestors.includes(key)) {
          drafts += batch.files.length + (batch.emptyFolders?.length ?? 0);
        }
      }
      return {
        drafts,
        removals: pendingRemovals.filter((item) => item.ancestors.includes(key)).length,
        nameConflict: supportsFolders && changes.has(String(folderId)),
      };
    }

    function target(
      upload: NonNullable<DraftTreeOptions['stage']>,
      folderId: FolderId,
      keys: string[],
      names: string[],
    ): DocumentUploadTarget {
      const destinationId = supportsFolders ? folderId : undefined;
      const prefix = (supportsFolders ? names.slice(keys.length) : names).join('/') || null;
      return {
        destination: names.join(' / ') || undefined,
        upload: (selection) => upload(selection, destinationId, prefix, keys),
        createFolder: createFolder && (() => createFolder(destinationId, prefix, keys)),
      };
    }

    return {
      ...base,
      files,
      atFolder,
      folderChanges,
      uploadTo: stage
        ? (childId, title) =>
            childId != null && String(childId) !== String(id) && title
              ? target(stage, childId, [...realPath, 'folder:' + childId], [...path, title])
              : target(stage, id, realPath, path)
        : undefined,
      draftFolders: [...folders.values()].map(({ title, file_size, drafts }) => {
        const nested = [...path, title];
        return {
          id: 'draft:' + nested.join('/'),
          title: separateFolders.has(title) ? title + ' (новая папка)' : title,
          file_size,
          changes: { drafts, removals: 0 },
          uploadTarget: stage && target(stage, id, realPath, nested),
          children: <DraftFolder getContext={() => atFolder(id, realPath, nested)} />,
        };
      }),
    };
  }
  return atFolder(undefined, []);
}
