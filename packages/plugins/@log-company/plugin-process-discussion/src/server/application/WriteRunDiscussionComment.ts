/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { PROCESS_DISCUSSION_ATTACHMENT_PURPOSE } from '../../shared/processDiscussionAttachments';
import type {
  DiscussionAttachmentRepository,
  DiscussionAttachmentTransaction,
} from './ports/DiscussionAttachmentRepository';

import type { MentionSubmission } from '../../shared/discussionMentions';
import { MentionDenied, type MentionDelivery, type StoredMentions } from './DiscussionMentions';

export interface RunDiscussionCommentInput extends Pick<StoredMentions, 'forwardedFrom' | 'links'> {
  submission?: MentionSubmission;
  chatForwardVersion?: string;
  runId: string;
  actorId: string;
  text: string;
  attachmentIds: string[];
}

interface RunDiscussionCommentRepository {
  create(input: RunDiscussionCommentInput, transaction: DiscussionAttachmentTransaction): Promise<void>;
}

export class RunDiscussionAttachmentDenied extends Error {}
export class RunDiscussionAttachmentInUse extends RunDiscussionAttachmentDenied {}

export class WriteRunDiscussionComment {
  constructor(
    private readonly attachments: DiscussionAttachmentRepository,
    private readonly comments: RunDiscussionCommentRepository,
  ) {}

  async execute(
    input: RunDiscussionCommentInput,
    delivery?: MentionDelivery,
    existing?: DiscussionAttachmentTransaction,
    copy?: () => Promise<string[]>,
  ): Promise<void> {
    const save = async (transaction: DiscussionAttachmentTransaction) => {
      const { submission } = input;
      if (submission) {
        if (!delivery) throw new MentionDenied();
        if (await delivery.isReplay({ ...input, ...submission }, transaction)) return;
        if (submission.mentions.length) await delivery.validate(input.runId, submission.mentions, transaction);
      }
      // Copy only after acquiring the retry lock and ruling out an already committed request.
      if (copy) input = { ...input, attachmentIds: await copy() };
      for (const id of [...input.attachmentIds].sort()) {
        const attachment = await this.attachments.findById(id, transaction);
        if (attachment?.createdById !== input.actorId || attachment.purpose !== PROCESS_DISCUSSION_ATTACHMENT_PURPOSE) {
          throw new RunDiscussionAttachmentDenied();
        }
        if (await this.attachments.isReferenced(id, transaction)) throw new RunDiscussionAttachmentInUse();
      }
      await this.comments.create(input, transaction);
      if (submission && delivery) {
        const mentioned = new Set(submission.mentions.filter((ref) => ref.type === 'user').map((ref) => ref.id));
        mentioned.delete(input.actorId);
        const assigned = new Set(await delivery.assigned(input.runId, transaction));
        assigned.delete(input.actorId);
        for (const id of mentioned) assigned.delete(id);
        if (mentioned.size) await delivery.notify('mention', submission.requestId, [...mentioned], transaction);
        if (assigned.size) await delivery.notify('assigned', submission.requestId, [...assigned], transaction);
      }
    };
    return existing ? save(existing) : this.attachments.withTransaction(save);
  }
}
