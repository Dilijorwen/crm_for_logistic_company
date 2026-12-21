/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

export interface IncomingFile {
  name: string;
  mimeType: string;
  download(): Promise<Uint8Array>;
}

export interface ChatReply {
  telegramId: string;
  replyTo: number;
  messageId: number;
  text: string;
  file?: IncomingFile;
}

export type ReplyResult = 'sent' | 'duplicate' | 'unavailable' | 'invalidFile';

export interface ChatReplies {
  reply(input: ChatReply): Promise<ReplyResult>;
}
