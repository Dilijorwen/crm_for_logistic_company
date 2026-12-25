/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { DocumentActor } from '../../application/ports/ProcessDocumentsRepository';
import type { DocumentSectionAccess } from '../../application/DocumentSectionAccess';
import type { NocoBaseProcessDocumentAccess } from '../../infrastructure/nocobase/NocoBaseProcessDocumentAccess';
import { documentRecordId, maxDocumentAccessChanges } from '../../../contracts/processDocuments';
import { ProcessDocumentsError } from '../../domain/documents/DocumentErrors';
import { documentAction, documentPostAction } from './documentHttp';
import { actionValues, asRecord, ownerId, requiredIdentifier } from './documentInput';
import { nativeAttachmentSection } from './filterNativeAttachments';
import { parseAccessChange, parseSectionRules, parseGrants, sectionTarget } from './documentAccessInput';
import type { ProcessDocumentsActions } from './ProcessDocumentsActions';

function assertSettingsAccess(actor: DocumentActor) {
  if (!actor.isRoot) {
    throw new ProcessDocumentsError('DOCUMENT_ACCESS_DENIED', 'Настройка доступа доступна администратору.');
  }
}

export function documentAccessActions(
  actions: Pick<
    ProcessDocumentsActions,
    'getFolderConstraints' | 'folderPatterns' | 'accessJournal' | 'saveAccessChanges' | 'setFolderAccess'
  >,
  access: NocoBaseProcessDocumentAccess,
  sectionAccess: DocumentSectionAccess,
  clearReviews: () => void,
  catalogRevision: (actor: DocumentActor) => Promise<string>,
) {
  return {
    getFolderConstraints: documentAction(async (context, actor) => {
      assertSettingsAccess(actor);
      const values = actionValues(context);
      const companyId = ownerId(values.companyId);
      if (values.virtualFolder === 'corporate' && companyId) {
        const parentId =
          values.folderId == null ? null : requiredIdentifier(values.folderId, 'FOLDER_NOT_FOUND', 'Папка не найдена.');
        context.body = {
          constraints: await actions.getFolderConstraints.virtualCorporate(companyId, parentId, actor),
        };
      } else {
        const folderId = requiredIdentifier(values.folderId, 'FOLDER_NOT_FOUND', 'Папка не найдена.');
        context.body = { constraints: await actions.getFolderConstraints.execute(folderId, companyId, actor) };
      }
    }),

    listCompanyFolderPatterns: documentAction(async (context, actor) => {
      assertSettingsAccess(actor);
      context.body = { folders: await actions.folderPatterns.companyRoots(actor) };
    }),

    accessJournal: documentAction(async (context, actor) => {
      assertSettingsAccess(actor);
      context.body = await actions.accessJournal.execute(actor);
    }),

    getFolderPatternAccess: documentAction(async (context, actor) => {
      assertSettingsAccess(actor);
      const folderId = documentRecordId(actionValues(context).folderId);
      if (!folderId) throw new ProcessDocumentsError('INVALID_DOCUMENT_SCOPE', 'Укажите папку.');
      context.body = await actions.folderPatterns.get(folderId, actor);
    }),

    setFolderPatternAccess: documentPostAction(async (context, actor) => {
      assertSettingsAccess(actor);
      const values = actionValues(context);
      const changes = [parseAccessChange({ ...values, kind: 'pattern' })];
      if (values.local !== undefined)
        changes.push(parseAccessChange({ ...asRecord(values.local), kind: 'folder', folderId: values.folderId }));
      await actions.saveAccessChanges.execute(changes, actor);
      clearReviews();
      context.body = true;
    }),

    saveAccessChanges: documentPostAction(async (context, actor) => {
      assertSettingsAccess(actor);
      const { changes } = actionValues(context);
      if (!Array.isArray(changes) || !changes.length || changes.length > maxDocumentAccessChanges) {
        throw new ProcessDocumentsError('INVALID_FOLDER_ACCESS', 'Неверное количество настроек доступа.');
      }
      await actions.saveAccessChanges.execute(
        changes.map((item) => parseAccessChange(item)),
        actor,
      );
      clearReviews();
      context.body = true;
    }),

    setFolderAccess: documentAction(async (context, actor) => {
      const values = actionValues(context);
      const folderId = requiredIdentifier(values.folderId, 'FOLDER_NOT_FOUND', 'Папка не найдена.');
      const expectedGrants = values.expectedGrants === undefined ? undefined : parseGrants(values.expectedGrants);
      await actions.setFolderAccess.execute(folderId, parseGrants(values.grants), actor, expectedGrants);
      clearReviews();
      context.body = true;
    }),

    sectionPermissions: documentAction(async (context, actor) => {
      const companyId = ownerId(actionValues(context).companyId);
      const permissions = await access.sectionPermissions(companyId, actor);
      context.body = companyId ? permissions : { ...permissions, accessRevision: await catalogRevision(actor) };
    }),

    attachmentPermissions: documentAction(async (context, actor) => {
      const values = actionValues(context);
      const section =
        typeof values.resource === 'string' && values.resource.endsWith('.documents')
          ? nativeAttachmentSection(values.resource)
          : undefined;
      const id = ownerId(values.recordId);
      if (!section || !id) throw new ProcessDocumentsError('INVALID_DOCUMENT_SCOPE', 'Укажите карточку документа.');
      context.body = await access.attachmentPermissions(section, id, actor);
    }),

    getSectionAccess: documentAction(async (context, actor) => {
      assertSettingsAccess(actor);
      const { section, companyId } = sectionTarget(actionValues(context));
      if (companyId) await access.assertCompanyExists(companyId);
      context.body = await sectionAccess.get(section, companyId);
    }),

    setSectionAccess: documentPostAction(async (context, actor) => {
      assertSettingsAccess(actor);
      const values = actionValues(context);
      const { section, companyId } = sectionTarget(values);
      if (companyId) await access.assertCompanyExists(companyId);
      const expectedRules = values.expectedRules === undefined ? undefined : parseSectionRules(values.expectedRules);
      await sectionAccess.save(section, companyId, parseSectionRules(values.rules), expectedRules);
      clearReviews();
      context.body = true;
    }),
  };
}
