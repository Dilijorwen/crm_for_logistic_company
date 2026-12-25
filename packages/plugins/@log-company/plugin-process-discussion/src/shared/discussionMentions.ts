/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

export const mentionTypes = ['user', 'run', 'shipment', 'cargo'] as const;
export type MentionType = (typeof mentionTypes)[number];
export interface MentionTarget {
  type: MentionType;
  id: string;
}

export interface MentionOption extends MentionTarget {
  label: string;
  detail?: string;
}

export interface MentionReference extends MentionTarget {
  /** UTF-16 index of the single @ placeholder in the stored text. */
  offset: number;
}

export interface MentionSubmission {
  requestId: string;
  mentions: MentionReference[];
}

export type VisibleMention = { offset: number; type?: MentionType; label: string };
export const unavailableLabel = 'Запись недоступна';
export const mentionKey = ({ type, id }: MentionTarget) => type + ':' + id;
