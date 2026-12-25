/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { MentionReference } from '../../shared/discussionMentions';

export type CommentKey = { kind: 'run' | 'shipment'; id: string };
export type CommentSelection = { kind: 'run' | 'process' | 'shipment'; id: string; ownerId: string };

// Labels are reader-specific. They never become part of the chat copy or its notification.
export function forwardableText(text: string, refs: MentionReference[] = []) {
  let result = '';
  let offset = 0;
  for (const ref of refs) {
    if (ref.offset < offset || text[ref.offset] !== '@') return '';
    result += text.slice(offset, ref.offset) + '[упоминание]';
    offset = ref.offset + 1;
  }
  return (result + text.slice(offset)).trim();
}
