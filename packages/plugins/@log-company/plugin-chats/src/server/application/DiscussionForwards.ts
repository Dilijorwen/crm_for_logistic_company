/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { CHAT_LIMITS } from '../../shared/chatLimits';
import { ChatAccessService } from './ChatAccessService';
import type { SendChatMessage } from './SendChatMessage';
import type { TransactionContext } from './ports/TransactionManager';
import { ChatError } from '../domain/chat/ChatErrors';

export interface DiscussionOrigin {
  kind: 'shipment' | 'run';
  id: string;
}

export interface SavedSource extends DiscussionOrigin {
  messageId: string;
}

export interface FileReference {
  kind: 'run' | 'shipment' | 'document' | 'contracts' | 'permit_documents' | 'our_companies';
  ownerId: string;
  fileId: string;
  companyId?: string;
  fingerprint: string;
}

export type StoredLink = FileReference & { messageId: string; position: number };
export type Origin = { kind: DiscussionOrigin['kind'] | 'file'; id: string };
export interface SelectedPart {
  messageId: string;
  attachmentIds?: string[];
  textOnly?: true;
}
export interface SourceAttachment {
  messageId: string;
  id: string;
  fileName: string;
  size: number;
}
interface ProcessMessage {
  id: string;
  text: string;
  forwardedFrom: string;
  files: Omit<SourceAttachment, 'messageId'>[];
  links: FileReference[];
}
export interface ChatTextRow {
  authorName: string;
  forwardedFrom: string | null;
  id: string;
  text: string | null;
  messageType: string;
  linkedFiles: boolean;
  discussion: boolean;
}

export interface SourceRepository {
  texts(chatId: string, ids: string[], tx?: TransactionContext): Promise<ChatTextRow[]>;
  attachments(ids: string[], tx?: TransactionContext): Promise<SourceAttachment[]>;
  links(chatId: string, ids: string[], tx?: TransactionContext): Promise<StoredLink[]>;
  saveLinks(messageId: string, files: FileReference[], tx: TransactionContext): Promise<void>;
  previous(key: string, tx: TransactionContext): Promise<(Origin & { version: string }) | undefined>;
  save(source: Origin & { messageId: string }, key: string, version: string, tx: TransactionContext): Promise<void>;
  list(chatId: string, ids: string[]): Promise<SavedSource[]>;
}

interface Input {
  actorId: string;
  chatId: string;
  requestId: string;
  source: Origin;
  files?: FileReference[];
  version: string;
  text: string;
}

export class DiscussionForwards {
  constructor(
    private readonly access: ChatAccessService,
    private readonly send: SendChatMessage,
    private readonly sources: SourceRepository,
  ) {}

  async write(input: Input, tx: TransactionContext) {
    const { actorId, chatId, requestId, source, version, text } = input;
    if (source.kind === 'file' && !input.files?.length) return 'invalid';
    if (!tx || !/^[0-9a-f]{32}$/.test(requestId)) return 'invalid';
    try {
      // The chat row lock also serializes retries and membership changes.
      await this.access.requireAvailableSender(chatId, actorId, tx);
      const key = [actorId, chatId, requestId].join(':');
      const previous = await this.sources.previous(key, tx);
      if (previous)
        return previous.kind === source.kind && previous.id === source.id && previous.version === version
          ? 'ok'
          : 'conflict';
      const message = await this.send.execute({ actorId, chatId, text, replyToMessageId: null }, tx);
      if (input.files?.length) await this.sources.saveLinks(message.id, input.files, tx);
      await this.sources.save({ kind: source.kind, id: source.id, messageId: message.id }, key, version, tx);
      return 'ok';
    } catch (error) {
      if (error instanceof ChatError) return error.code === 'VALIDATION_ERROR' ? 'invalid' : 'denied';
      throw error;
    }
  }

  async texts(actorId: string, chatId: string, ids: string[], tx?: TransactionContext) {
    if (!ids.length) return;
    try {
      await this.access.requireActiveMember(chatId, actorId, tx);
      const rows = await this.sources.texts(chatId, ids, tx);
      if (rows.length !== ids.length) return;
      const result: Array<{ id: string; text: string }> = [];
      for (const row of rows) {
        // Links without a discussion carry a generated file placeholder, not a caption.
        if (row.messageType === 'system' || !row.text?.trim() || (row.linkedFiles && !row.discussion)) return;
        result.push({ id: row.id, text: row.text.trim() });
      }
      return result;
    } catch (error) {
      if (error instanceof ChatError) return;
      throw error;
    }
  }

  async parts(actorId: string, chatId: string, items: SelectedPart[], tx?: TransactionContext) {
    if (!items.length || items.length > CHAT_LIMITS.maximumSelection) return;
    try {
      await this.access.requireActiveMember(chatId, actorId, tx);
      const ids = items.map((item) => item.messageId);
      const rows = await this.sources.texts(chatId, ids, tx);
      if (rows.length !== items.length || rows.some((row) => row.messageType === 'system')) return;
      const attachments = await this.sources.attachments(ids, tx);
      const references = rows.some((row) => row.linkedFiles) ? await this.sources.links(chatId, ids, tx) : [];
      const result: ProcessMessage[] = [];
      let count = 0,
        bytes = 0;
      for (const row of rows) {
        const part = items.find((item) => item.messageId === row.id);
        if (!part || (part.textOnly && (!row.discussion || !row.linkedFiles || part.attachmentIds))) return;
        const text = part.attachmentIds || (row.linkedFiles && !row.discussion) ? '' : row.text?.trim() ?? '';
        const files = attachments
          .filter((file) => file.messageId === row.id && (!part.attachmentIds || part.attachmentIds.includes(file.id)))
          .map(({ id, fileName, size }) => ({ id, fileName, size }));
        if (part.attachmentIds && files.length !== part.attachmentIds.length) return;
        const links = part.textOnly
          ? []
          : references
              .filter((link) => link.messageId === row.id)
              .map(({ kind, ownerId, fileId, companyId, fingerprint }) => ({
                kind,
                ownerId,
                fileId,
                ...(companyId && { companyId }),
                fingerprint,
              }));
        if (row.linkedFiles && (files.length || (!part.textOnly && !links.length))) return;
        const total = files.length + links.length;
        if ((!text && !total) || total > CHAT_LIMITS.maximumAttachmentsPerMessage) return;
        count += total;
        for (const file of files) {
          if (!Number.isSafeInteger(file.size) || file.size <= 0 || file.size > CHAT_LIMITS.maximumAttachmentSizeBytes)
            return;
          bytes += file.size;
        }
        if (count > CHAT_LIMITS.maximumSelection || bytes > CHAT_LIMITS.maximumSelectionBytes) return;
        result.push({ id: row.id, text, forwardedFrom: row.forwardedFrom || row.authorName, files, links });
      }
      return result;
    } catch (error) {
      if (error instanceof ChatError) return;
      throw error;
    }
  }

  async links(actorId: string, chatId: string, ids: string[], tx?: TransactionContext) {
    if (!ids.length) return [];
    try {
      await this.access.requireActiveMember(chatId, actorId, tx);
      return await this.sources.links(chatId, ids, tx);
    } catch (error) {
      if (error instanceof ChatError) return [];
      throw error;
    }
  }

  async list(actorId: string, chatId: string, ids: string[]) {
    if (!ids.length) return [];
    try {
      await this.access.requireActiveMember(chatId, actorId);
      return await this.sources.list(chatId, ids);
    } catch (error) {
      if (error instanceof ChatError) return [];
      throw error;
    }
  }
}
