/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { mentionTypes, type MentionReference, type MentionSubmission } from '../../shared/discussionMentions';
import type { DiscussionAttachmentTransaction } from './ports/DiscussionAttachmentRepository';
import type { RunDiscussionCommentInput } from './WriteRunDiscussionComment';

export class MentionDenied extends Error {}
export class MentionConflict extends Error {}
export class NotificationUnavailable extends Error {}

export interface ForwardedLink {
  kind: 'run' | 'shipment' | 'document' | 'contracts' | 'permit_documents' | 'our_companies';
  ownerId: string;
  fileId: string;
  companyId?: string;
  fingerprint: string;
}
export interface StoredMentions {
  forwardedFrom?: string;
  links?: ForwardedLink[];
  chatForwardVersion?: string;
  runId: string;
  attachmentIds: string[];
  refs: MentionReference[];
}

export interface MentionDelivery {
  isReplay(
    input: RunDiscussionCommentInput & MentionSubmission,
    transaction: DiscussionAttachmentTransaction,
  ): Promise<boolean>;
  validate(runId: string, refs: MentionReference[], transaction: DiscussionAttachmentTransaction): Promise<void>;
  assigned(runId: string, transaction: DiscussionAttachmentTransaction): Promise<string[]>;
  notify(
    kind: 'mention' | 'assigned',
    requestId: string,
    recipients: string[],
    transaction: DiscussionAttachmentTransaction,
  ): Promise<void>;
}

export function parseMentions(text: string, refs: unknown, requestId: unknown): MentionSubmission | undefined {
  if (
    typeof requestId !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(requestId)
  )
    return;
  if (refs === undefined) return { requestId, mentions: [] };
  if (!Array.isArray(refs) || !refs.length || refs.length > 50) return;
  const mentions: MentionReference[] = [];
  let previous = -1;
  for (const ref of refs) {
    if (
      !ref ||
      !mentionTypes.includes(ref.type) ||
      typeof ref.id !== 'string' ||
      !/^[1-9]\d{0,18}$/.test(ref.id) ||
      BigInt(ref.id) > 9223372036854775807n ||
      (ref.type === 'user' && !Number.isSafeInteger(Number(ref.id))) ||
      !Number.isInteger(ref.offset) ||
      ref.offset <= previous ||
      text[ref.offset] !== '@'
    )
      return;
    previous = ref.offset;
    mentions.push({ offset: ref.offset, type: ref.type, id: ref.id });
  }
  return { requestId, mentions };
}
