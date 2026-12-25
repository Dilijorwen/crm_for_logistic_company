/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { MentionOption, MentionReference, MentionSubmission } from '../../../../shared/discussionMentions';

export type DraftTag = MentionOption & { offset: number };
export interface MentionDraft {
  tags: DraftTag[];
  requestId: string;
  attachmentKey?: string;
}

export function submissionDraft(
  draft: MentionDraft | undefined,
  attachmentIds: readonly (string | number)[],
): MentionDraft {
  const attachmentKey = JSON.stringify(attachmentIds);
  if (draft && (draft.attachmentKey === undefined || draft.attachmentKey === attachmentKey)) {
    return { ...draft, attachmentKey };
  }
  return { tags: draft?.tags ?? [], requestId: discussionRequestId(), attachmentKey };
}

export function taggedDraft(tags: DraftTag[]): MentionDraft | undefined {
  if (tags.length) return { tags, requestId: discussionRequestId() };
}

export function discussionRequestId() {
  // getRandomValues is also available on local HTTP installations.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}

// An edit inside a label turns it into ordinary text. Moving an intact label preserves its identity.
export function updateTags(tags: DraftTag[], before: string, after: string, caret: number) {
  let start = 0;
  while (start < caret && start < before.length && before[start] === after[start]) start++;
  let end = before.length;
  const delta = after.length - before.length;
  while (end > start && end + delta > caret && before[end - 1] === after[end + delta - 1]) end--;
  return tags.flatMap((tag) => {
    if (tag.offset + tag.label.length + 1 <= start) return [tag];
    if (tag.offset < end) return [];
    return [{ ...tag, offset: tag.offset + delta }];
  });
}

export function mentionQuery(text: string, caret: number, tags: DraftTag[]) {
  const match = /(?:^|[\s(,;])@([^@\n]{0,100})$/.exec(text.slice(0, caret));
  if (!match) return;
  const offset = caret - match[1].length - 1;
  if (tags.some((tag) => offset >= tag.offset && offset <= tag.offset + tag.label.length)) return;
  return { query: match[1], offset, caret };
}

export function prepareMentions(
  value: string,
  metadata?: MentionDraft,
): { text: string; submission?: MentionSubmission } {
  if (!metadata?.tags.length) return { text: value.trim() };
  const mentions: MentionReference[] = [];
  let text = '';
  let from = 0;
  for (const { id, type, offset, label } of metadata.tags) {
    if (offset < from || !value.startsWith('@' + label, offset)) throw new Error('Проверьте упоминания в тексте.');
    text += value.slice(from, offset);
    if (!mentions.length) text = text.trimStart();
    mentions.push({ id, type, offset: text.length });
    text += '@';
    from = offset + 1 + label.length;
  }
  return { text: (text + value.slice(from)).trimEnd(), submission: { mentions, requestId: metadata.requestId } };
}
