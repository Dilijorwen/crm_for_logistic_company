/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

export type FolderIssue = 'missingFolder' | 'disabled' | 'offline' | 'denied';
export type FileIssue = 'missingFile' | 'missingFolder' | 'unreadable';
export type IntegrityIssue = FolderIssue | FileIssue | 'invalidRecord';

export interface UnavailableFile {
  id: string;
  title: string;
  reason: FileIssue;
}

export interface IntegrityFinding {
  id: string;
  title: string;
  owner: string;
  folders: string[];
  size: number;
  reason: IntegrityIssue;
  version?: string;
}

export interface IntegrityPage {
  checked: number;
  issues: IntegrityFinding[];
  next?: string;
}

export type DocumentEventKind =
  | 'missingFile'
  | 'missingFolder'
  | 'returned'
  | 'restored'
  | 'forgotten'
  | 'deleted'
  | 'renamed';

export interface DocumentEvent {
  id: string;
  target: 'file' | 'folder';
  targetId: string;
  owner: string;
  title: string;
  nextTitle?: string;
  kind: DocumentEventKind;
  actorId: string;
  occurredAt: string;
}

export interface DocumentEventPage {
  events: DocumentEvent[];
  next?: string;
}
