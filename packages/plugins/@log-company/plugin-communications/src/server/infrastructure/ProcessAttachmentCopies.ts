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
import { generateFileKey, type default as FileStorage } from '@log-company/plugin-file-storage';
import type { ChatFile } from '../application/ForwardToProcess';

const maxBytes = 25 * 1024 * 1024;
type Pending = { storageId: string; filename: string; key: string };
type Download = (
  id: string,
  actor: string,
) => Promise<{ fileName: string; size: number; mimeType: string; content: unknown }>;

// One instance per forwarding request. Only native uploads reach this adapter.
export class ProcessAttachmentCopies {
  private readonly pending: Pending[] = [];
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
      return await this.plugin.db.sequelize.transaction(work);
    } catch (error) {
      // A connection error can occur after COMMIT. Preserve objects referenced by committed rows.
      for (const { storageId, filename, key } of this.pending) {
        try {
          const saved = await this.plugin.db.getRepository('attachments').findOne({ filter: { storageId, filename } });
          if (!saved) await this.storage.deletionQueue.enqueue('attachments', [key], { currentOnly: true });
        } catch {
          this.plugin.app.logger.error('Не удалось запланировать очистку копии вложения процесса.');
        }
      }
      throw error;
    } finally {
      this.pending.length = 0;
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
      const source = await this.download(file.id, this.actor);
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
      await this.storage.storage.area('attachments').store({ key, filePath, size, contentType: mimetype });
      this.pending.push({ storageId, filename, key });
      const ext = extname(fileName);
      const attachment = await db.getRepository('attachments').create({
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
