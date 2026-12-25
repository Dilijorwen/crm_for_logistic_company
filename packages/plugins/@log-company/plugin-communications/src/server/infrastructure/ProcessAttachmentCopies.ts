/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { createWriteStream } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, extname, basename } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { Transaction } from '@nocobase/database';
import type { Plugin } from '@nocobase/server';
import { inspectChatAttachment } from '@log-company/plugin-chats';
import {
  FileStorageError,
  generateFileKey,
  withStorageTransaction,
  type default as FileStorage,
} from '@log-company/plugin-file-storage';
import type { ChatFile } from '../application/ForwardToProcess';

const maxBytes = 25 * 1024 * 1024;
type Download = (
  id: string,
  actor: string,
  transaction: Transaction,
) => Promise<{ fileName: string; size: number; mimeType: string; content: unknown }>;

// One instance per forwarding request. Only native uploads reach this adapter.
export class ProcessAttachmentCopies {
  private readonly pending = new Set<string>();
  constructor(
    private readonly plugin: Plugin,
    private readonly actor: string,
    private readonly download: Download,
  ) {}
  private get storage() {
    return this.plugin.app.pm.get<FileStorage>('@log-company/plugin-file-storage');
  }

  async transaction<R>(work: (tx: Transaction) => Promise<R>) {
    try {
      return await withStorageTransaction(this.plugin.db, work, async () => {
        if (!this.pending.size) return;
        try {
          await this.storage.deletionQueue.enqueue('attachments', [...this.pending], { currentOnly: true });
        } catch {
          this.plugin.app.logger.error('Не удалось запланировать очистку копии вложения процесса.');
        }
      });
    } finally {
      this.pending.clear();
    }
  }

  async copy(file: ChatFile, transaction: Transaction) {
    const { db } = this.plugin;
    const storage = await db.getRepository('storages').findOne({
      filter: { name: 'log-company-files', type: 'log-company-private-minio' },
      transaction,
    });
    if (!storage || !this.storage?.storage) throw new Error('Хранилище вложений недоступно.');
    const storageId = String(storage.get('id'));
    const path = String(storage.get('path') || '').replace(/^\/|\/$/g, '');
    const { size, fileName } = file;
    const filename = generateFileKey('', fileName);
    const key = [path, filename].filter(Boolean).join('/');
    const dir = await mkdtemp(join(tmpdir(), 'discussion-'));
    const filePath = join(dir, filename);
    try {
      const source = await this.download(file.id, this.actor, transaction);
      if (!(source.content instanceof Readable)) throw new Error('Не удалось прочитать файл чата.');
      if (source.size !== size || source.fileName !== fileName || size > maxBytes) {
        source.content.destroy();
        throw new Error('Вложение изменилось.');
      }
      let received = 0;
      const limit = new Transform({
        transform(chunk: Buffer, _encoding, done) {
          received += chunk.length;
          if (received > size) return done(new Error('Размер файла изменился.'));
          done(null, chunk);
        },
      });
      await pipeline(source.content, limit, createWriteStream(filePath, { flags: 'wx', mode: 0o600 }));
      if (received !== size) throw new Error('Размер файла изменился.');
      const mimetype = await inspectChatAttachment(filePath, fileName, size, source.mimeType);
      // The upload can succeed before the reply is lost. A create-only conflict belongs to another object.
      this.pending.add(key);
      try {
        await this.storage.storage.area('attachments').store({ key, filePath, size, contentType: mimetype });
      } catch (error) {
        if (error instanceof FileStorageError && error.code === 'conflict') this.pending.delete(key);
        throw error;
      }
      const ext = extname(fileName);
      const attachment = await db.getRepository('attachments').create({
        context: { state: { currentUser: { id: this.actor } } },
        values: {
          storageId,
          title: basename(fileName, ext),
          filename,
          path,
          extname: ext,
          mimetype,
          size,
          createdById: this.actor,
          meta: { attachmentPurpose: 'process-discussion' },
        },
        transaction,
      });
      return String(attachment.get('id'));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
}
