/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { parseCatalogSearch } from '../../application/SearchCatalogDocuments';
import { parseCatalogList } from './parseCatalogList';
import { actionValues, catalogIdentifier } from './documentInput';
import { documentAction, sendDocumentFile } from './documentHttp';
import type { ProcessDocumentsActions } from './ProcessDocumentsActions';

export function documentCatalogActions(
  actions: Pick<ProcessDocumentsActions, 'companyFileCatalog' | 'permitCatalog' | 'search'>,
) {
  return {
    catalogList: documentAction(async (context, actor) => {
      const { query, page } = parseCatalogList(actionValues(context));
      context.body = await actions.companyFileCatalog.list(query, page, actor);
    }),

    catalogRunFolders: documentAction(async (context, actor) => {
      const values = actionValues(context);
      if (values.processes === true && values.companyId === undefined) {
        context.body = { folders: await actions.companyFileCatalog.processFolders(actor) };
        return;
      }
      const companyId = catalogIdentifier(values.companyId);
      context.body = { folders: await actions.companyFileCatalog.runFolders(companyId, actor) };
    }),

    openCatalogAttachment: documentAction(async (context, actor) => {
      const { companyId, contractId, attachmentId } = actionValues(context);
      const file = await actions.companyFileCatalog.open(
        catalogIdentifier(companyId),
        catalogIdentifier(contractId),
        catalogIdentifier(attachmentId),
        actor,
      );
      sendDocumentFile(context, file);
    }),

    permitCatalogFolders: documentAction(async (context, actor) => {
      const { companyId } = actionValues(context);
      context.body = {
        folders: await actions.permitCatalog.folders(catalogIdentifier(companyId), actor),
      };
    }),

    permitCatalogFiles: documentAction(async (context, actor) => {
      const { companyId, permitId } = actionValues(context);
      context.body = {
        files: await actions.permitCatalog.files(catalogIdentifier(companyId), catalogIdentifier(permitId), actor),
      };
    }),

    openPermitCatalogFile: documentAction(async (context, actor) => {
      const { companyId, permitId, attachmentId } = actionValues(context);
      const file = await actions.permitCatalog.open(
        catalogIdentifier(companyId),
        catalogIdentifier(permitId),
        catalogIdentifier(attachmentId),
        actor,
      );
      sendDocumentFile(context, file);
    }),

    search: documentAction(async (context, actor) => {
      const request = parseCatalogSearch(actionValues(context));
      context.body = await actions.search.execute(request, actor);
    }),
  };
}
