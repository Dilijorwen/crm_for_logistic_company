/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Database } from '@nocobase/database';
import { QueryTypes } from 'sequelize';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { IncomingFile } from '../application/ChatReplies';
import type { AttachmentRef, ChatFileSource, OutgoingFile } from '../application/ForwardNotifications';
import { chatTables } from './NocoBaseChatQueue';
import type { ReplyTarget } from './NocoBaseChatReplies';
import { linkedUserHasRole } from './linkedUserAccess';

interface Upload {
  originalName: string;
  filePath: string;
  size: number;
  declaredMimeType: string;
  detectedMimeType: string;
}

export interface ChatFiles {
  types: { detect(path: string, name: string): Promise<string> };
  upload: {
    execute(
      input: ReplyTarget & { text: string; files: Upload[] },
      reserve: (transaction: unknown) => Promise<void>,
    ): Promise<unknown>;
  };
  download: {
    execute(
      id: string,
      userId: string,
      expected: { messageId: string; memberId: string },
    ): Promise<{ content: unknown; fileName: string; mimeType: string; size: number }>;
  };
}

function isReadable(value: unknown): value is AsyncIterable<Uint8Array> {
  return typeof value === 'object' && value !== null && Symbol.asyncIterator in value;
}

export class NocoBaseChatFiles implements ChatFileSource {
  constructor(
    private readonly db: Database,
    private readonly resolve: () => ChatFiles | undefined,
    private readonly botId: () => number | undefined,
  ) {}

  async open(ref: AttachmentRef, telegramId: string): Promise<OutgoingFile | null> {
    const files = this.resolve();
    if (!files) return null;
    const file = await files.download.execute(ref.id, ref.userId, ref);
    if (!isReadable(file.content)) throw Error('Unreadable attachment');
    let bytes = 0;
    const chunks: Buffer[] = [];
    for await (const chunk of file.content) {
      bytes += chunk.byteLength;
      if (bytes > file.size || bytes > 25 * 1024 * 1024) return null;
      chunks.push(Buffer.from(chunk));
    }
    if (!bytes || bytes !== file.size) throw Error('Incomplete attachment');
    // A user can unlink Telegram, leave the chat or delete the message while storage is being read.
    const t = chatTables(this.db);
    const [active] = await this.db.sequelize.query(
      `SELECT 1 FROM ${t.links} l
        JOIN ${t.members} r ON r.user_id=l.${t.owner} AND r.id=:memberId AND r.left_at IS NULL AND NOT r.is_muted
        JOIN ${t.chats} c ON c.id=r.chat_id AND c.deleted_at IS NULL
        JOIN ${t.messages} m ON m.chat_id=c.id AND m.id=:messageId AND m.deleted_at IS NULL
        WHERE l.${t.owner}=:userId AND l.${t.bot}=:botId AND l.${t.telegram}=:telegramId AND m.created_at>=l.${t.since}
          AND ${t.incoming} AND ${linkedUserHasRole(this.db, t.owner)}`,
      { type: QueryTypes.SELECT, replacements: { ...ref, telegramId, botId: this.botId() ?? null } },
    );
    if (!active) return null;
    return { name: file.fileName, mimeType: file.mimeType, bytes: Buffer.concat(chunks, bytes) };
  }

  async upload(
    target: ReplyTarget,
    text: string,
    file: IncomingFile,
    reserve: (transaction: unknown) => Promise<void>,
  ): Promise<void> {
    const files = this.resolve();
    if (!files) throw Error('Chat uploads unavailable');
    const data = await file.download();
    const directory = await mkdtemp(join(tmpdir(), 'crm-telegram-'));
    const filePath = join(directory, 'upload');
    try {
      await writeFile(filePath, data, { mode: 0o600, flag: 'wx' });
      const detectedMimeType = await files.types.detect(filePath, file.name);
      const declaredMimeType =
        !file.mimeType || file.mimeType === 'application/octet-stream' ? detectedMimeType : file.mimeType;
      await files.upload.execute(
        {
          ...target,
          text,
          files: [
            {
              filePath,
              originalName: file.name,
              size: data.byteLength,
              detectedMimeType,
              declaredMimeType,
            },
          ],
        },
        reserve,
      );
    } finally {
      await rm(directory, { force: true, recursive: true });
    }
  }
}
