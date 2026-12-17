/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

export type ProcessDocumentsErrorCode =
  | 'DOCUMENT_ACCESS_CONFLICT'
  | 'INVALID_DOCUMENT_SEARCH'
  | 'INVALID_DOCUMENT_SCOPE'
  | 'OWNER_NOT_FOUND'
  | 'OWNER_HAS_SHARED_DOCUMENTS'
  | 'DOCUMENT_ACCESS_DENIED'
  | 'INVALID_FOLDER_ACCESS'
  | 'INVALID_UPLOAD'
  | 'INVALID_DOCUMENT_NAME'
  | 'DOCUMENT_NAME_CONFLICT'
  | 'DOCUMENT_SHARE_ACCESS_DENIED'
  | 'DOCUMENT_SHARE_UNAVAILABLE'
  | 'SHIPMENT_REQUIRED'
  | 'SHIPMENT_NOT_FOUND'
  | 'FOLDER_NOT_FOUND'
  | 'DOCUMENT_NOT_FOUND'
  | 'ATTACHMENT_IN_USE'
  | 'ATTACHMENT_STORAGE_UNSUPPORTED'
  | 'ATTACHMENT_STORAGE_FAILED'
  | 'INVALID_DRAFT_TOKEN'
  | 'FORM_DRAFT_BUSY'
  | 'FORM_DRAFT_EXPIRED'
  | 'SHIPMENT_ACCESS_DENIED'
  | 'DRAFT_ACCESS_DENIED'
  | 'CROSS_SCOPE_FOLDER'
  | 'FOLDER_TITLE_REQUIRED'
  | 'FILES_REQUIRED'
  | 'FOLDER_SELF_PARENT'
  | 'FOLDER_CYCLE'
  | 'STORAGE_UPLOAD_FAILED';

export class ProcessDocumentsError extends Error {
  constructor(
    readonly code: ProcessDocumentsErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'ProcessDocumentsError';
  }
}
