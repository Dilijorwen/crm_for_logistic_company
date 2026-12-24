/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { MigrationContext, Transaction } from '@nocobase/database';
import type { Plugin } from '@nocobase/server';
import { createMockServer, type MockServer } from '@nocobase/test';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChatAccessService } from '../application/ChatAccessService';
import { DeleteChatMessage } from '../application/DeleteChatMessage';
import { ForwardChatMessage } from '../application/ForwardChatMessage';
import { HandleDeletedUser, OwnershipTransferConflict } from '../application/HandleDeletedUser';
import { UploadChatAttachments } from '../application/UploadChatAttachments';
import { fixedClock, sequentialIds } from '../application/__tests__/testDoubles';
import chatMembersCollection from '../collections/chatMembers';
import chatMessageAttachmentsCollection from '../collections/chatMessageAttachments';
import chatMessagesCollection from '../collections/chatMessages';
import chatsCollection from '../collections/chats';
import {
  ChatAccessDeniedError,
  MessageAlreadyDeletedError,
  MessageDeleteForbiddenError,
} from '../domain/chat/ChatErrors';
import { NocoBaseTransactionManager } from '../infrastructure/nocobase/NocoBaseTransactionManager';
import { NocoBaseUserDirectory } from '../infrastructure/nocobase/NocoBaseUserDirectory';
import { NocoBaseChatAttachmentRepository } from '../infrastructure/persistence/nocobase/NocoBaseChatAttachmentRepository';
import { NocoBaseChatMemberRepository } from '../infrastructure/persistence/nocobase/NocoBaseChatMemberRepository';
import { NocoBaseChatMessageRepository } from '../infrastructure/persistence/nocobase/NocoBaseChatMessageRepository';
import { NocoBaseChatRepository } from '../infrastructure/persistence/nocobase/NocoBaseChatRepository';
import { ChatUserHooks } from '../interfaces/hooks/ChatUserHooks';
import CreateChatSchemaMigration from '../migrations/20260717130000-create-chat-schema';
import EnforceChatSchemaMigration from '../migrations/20260717132000-enforce-chat-schema';

const runPostgresIntegration = process.env.CHAT_POSTGRES_INTEGRATION === '1' && process.env.DB_DIALECT === 'postgres';

interface UserModel {
  get(attribute: string): unknown;
}

describe.runIf(runPostgresIntegration)('chat PostgreSQL repositories', () => {
  let app: MockServer;
  let migration: CreateChatSchemaMigration;
  let enforcementMigration: EnforceChatSchemaMigration;
  let migrationApplied = false;
  let plugin: Plugin;
  let firstUserId: string;
  let secondUserId: string;

  beforeAll(async () => {
    if (!process.env.DB_TEST_PREFIX?.startsWith('chat_test')) {
      throw new Error('Chat integration tests require an isolated DB_TEST_PREFIX beginning with chat_test.');
    }
    app = await createMockServer({
      registerActions: true,
      acl: true,
      plugins: ['error-handler', 'field-sort', 'data-source-main', 'users'],
    });
    for (const collection of [
      chatsCollection,
      chatMembersCollection,
      chatMessagesCollection,
      chatMessageAttachmentsCollection,
    ]) {
      app.db.collection(collection);
    }
    await app.db.sync();
    const context: MigrationContext = {
      db: app.db,
      queryInterface: app.db.sequelize.getQueryInterface(),
      sequelize: app.db.sequelize,
    };
    migration = new CreateChatSchemaMigration(context);
    await migration.up();
    enforcementMigration = new EnforceChatSchemaMigration(context);
    await enforcementMigration.up();
    migrationApplied = true;
    plugin = { app, db: app.db } as unknown as Plugin;

    const firstUser = (await app.db.getRepository('users').create({
      values: { username: 'chat-integration-first', nickname: 'First integration user' },
    })) as unknown as UserModel;
    const secondUser = (await app.db.getRepository('users').create({
      values: { username: 'chat-integration-second', nickname: 'Second integration user' },
    })) as unknown as UserModel;
    firstUserId = String(firstUser.get('id'));
    secondUserId = String(secondUser.get('id'));
  });

  beforeEach(async () => {
    await app.db.sequelize.query('truncate table chat_message_attachments, chat_messages, chat_members, chats cascade');
  });

  afterAll(async () => {
    if (migration && migrationApplied) {
      await enforcementMigration.down();
      await migration.down();
    }
    if (app) {
      await app.destroy();
    }
  });

  it('creates the required constraints and indexes', async () => {
    const [indexRows] = (await app.db.sequelize.query(
      `select indexname, indexdef
       from pg_indexes
       where tablename in ('chats', 'chat_members', 'chat_messages', 'chat_message_attachments')`,
    )) as unknown as [Array<{ indexname: string; indexdef: string }>, unknown];
    const indexNames = indexRows.map((row) => row.indexname);

    expect(indexNames).toContain('chats_direct_key_unique');
    expect(indexRows.find((row) => row.indexname === 'chats_direct_key_unique')?.indexdef).not.toContain('WHERE');
    expect(indexNames).toContain('chat_members_active_user_unique');
    expect(indexNames).toContain('chat_messages_chat_created_idx');
    expect(indexNames).toContain('chat_message_attachments_storage_key_unique');
    await expect(
      app.db.sequelize.query(
        `insert into chats (id, type, title, direct_key, created_at, updated_at)
         values (910001, 'unsupported', null, null, now(), now())`,
      ),
    ).rejects.toThrow();

    const chats = new NocoBaseChatRepository(plugin);
    const transactions = new NocoBaseTransactionManager(plugin);
    await transactions.execute(async (transaction) => {
      await expect(
        chats.createDirectIfAbsent(
          {
            id: '910011',
            type: 'direct',
            title: null,
            directKey: 'integration-direct-key',
            createdById: firstUserId,
            now: new Date('2026-07-17T03:00:00.000Z'),
          },
          transaction,
        ),
      ).resolves.toMatchObject({ id: '910011', type: 'direct', title: null });
      await expect(
        chats.createDirectIfAbsent(
          {
            id: '910012',
            type: 'direct',
            title: null,
            directKey: 'integration-direct-key',
            createdById: firstUserId,
            now: new Date('2026-07-17T03:00:00.000Z'),
          },
          transaction,
        ),
      ).resolves.toBeNull();

      const members = new NocoBaseChatMemberRepository(plugin);
      const participant = {
        id: '910021',
        chatId: '910011',
        userId: firstUserId,
        memberName: 'First',
        role: 'member' as const,
        joinedAt: new Date('2026-07-17T03:00:00.000Z'),
        lastReadAt: new Date('2026-07-17T03:00:00.000Z'),
      };
      await expect(members.createIfAbsent(participant, transaction)).resolves.toMatchObject({ id: participant.id });
      const duplicate = { ...participant, id: '910022' };
      await expect(members.createIfAbsent(duplicate, transaction)).resolves.toBeNull();
      await members.markLeft(participant.id, participant.joinedAt, transaction);
      await expect(members.createIfAbsent(duplicate, transaction)).resolves.toMatchObject({ id: duplicate.id });
    });
  });

  it('rolls back related repository writes on failure', async () => {
    const chats = new NocoBaseChatRepository(plugin);
    const transactions = new NocoBaseTransactionManager(plugin);

    await expect(
      transactions.execute(async (transaction) => {
        await chats.create(
          {
            id: '920001',
            type: 'group',
            title: 'Rollback test',
            directKey: null,
            createdById: firstUserId,
            now: new Date('2026-07-17T03:00:00.000Z'),
          },
          transaction,
        );
        throw new Error('force rollback');
      }),
    ).rejects.toThrow('force rollback');

    await expect(chats.findById('920001')).resolves.toBeNull();
  });

  async function attachmentFixture() {
    const chats = new NocoBaseChatRepository(plugin);
    const members = new NocoBaseChatMemberRepository(plugin);
    const messages = new NocoBaseChatMessageRepository(plugin);
    const attachments = new NocoBaseChatAttachmentRepository(plugin);
    const transactions = new NocoBaseTransactionManager(plugin);
    const storage = { storeTemporary: vi.fn(), promote: vi.fn(), open: vi.fn(), delete: vi.fn() };
    const services = [
      new ChatAccessService(chats, members),
      chats,
      messages,
      attachments,
      new NocoBaseUserDirectory(plugin),
      storage,
      { warn: vi.fn(), error: vi.fn() },
      transactions,
      fixedClock(),
      sequentialIds(),
    ] as const;
    const now = fixedClock().now();
    await transactions.execute(async (tx) => {
      for (const id of ['960001', '960002']) {
        await chats.create({ id, type: 'group', title: 'Группа', directKey: null, createdById: firstUserId, now }, tx);
        await members.create(
          {
            id,
            chatId: id,
            userId: firstUserId,
            memberName: 'First',
            role: 'owner',
            joinedAt: now,
            lastReadAt: now,
          },
          tx,
        );
      }
    });
    const upload = new UploadChatAttachments(...services);
    const forward = new ForwardChatMessage(...services);
    const file = {
      originalName: 'doc.pdf',
      filePath: '/tmp/doc.pdf',
      declaredMimeType: 'application/pdf',
      detectedMimeType: 'application/pdf',
      size: 125,
    };
    const input = { chatId: '960001', actorId: firstUserId, text: 'Текст', files: [file] };
    return { storage, transactions, upload, forward, input };
  }

  it('only accepts a repeated request ID for the same ordered batch and the same files', async () => {
    const { storage, upload, forward, input } = await attachmentFixture();
    const first = await upload.execute(input);
    const second = await upload.execute({
      ...input,
      files: [input.files[0], { ...input.files[0], originalName: 'other.pdf' }],
    });
    const [a, b] = second.attachments;
    const whole = { messageId: first.id };
    const part = { messageId: second.id, attachmentIds: [a.id] };
    const request = {
      actorId: firstUserId,
      sourceChatId: input.chatId,
      chatId: '960002',
      items: [whole, part],
      requestId: 'b'.repeat(32),
    };
    storage.promote.mockClear();
    await Promise.all([forward.execute(request), forward.execute(request)]);
    expect(storage.promote).toHaveBeenCalledTimes(2);
    for (const items of [
      [whole, { ...part, attachmentIds: [b.id] }],
      [whole, { messageId: second.id }],
      [part, whole],
      [part],
    ]) {
      await expect(forward.execute({ ...request, items })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    }
    expect(storage.promote).toHaveBeenCalledTimes(2);
    const both = { ...request, requestId: 'c'.repeat(32) };
    for (const attachmentIds of [
      [a.id, b.id],
      [b.id, a.id],
    ]) {
      await forward.execute({ ...both, items: [{ ...part, attachmentIds }] });
    }
    expect(storage.promote).toHaveBeenCalledTimes(4);
  });

  it('respects original single-message forward keys across an upgrade', async () => {
    const { storage, upload, forward, input } = await attachmentFixture();
    const original = await upload.execute(input);
    const request = {
      actorId: firstUserId,
      sourceChatId: input.chatId,
      chatId: '960002',
      items: [{ messageId: original.id }],
      requestId: 'd'.repeat(32),
    };
    await forward.execute(request);
    await app.db.sequelize.query('update chat_messages set forward_key = :legacy where chat_id = :target', {
      replacements: {
        legacy: [firstUserId, request.chatId, original.id, request.requestId].join(':'),
        target: request.chatId,
      },
    });
    storage.promote.mockClear();
    await forward.execute(request);
    expect(storage.promote).not.toHaveBeenCalled();
  });

  it.each(['upload', 'forward'])('keeps committed files when %s loses the commit response', async (operation) => {
    const { storage, transactions, upload, forward, input } = await attachmentFixture();
    const original = operation === 'forward' ? await upload.execute(input) : null;
    const batch = {
      actorId: firstUserId,
      sourceChatId: input.chatId,
      chatId: '960002',
      items: [{ messageId: original?.id || '' }],
      requestId: 'a'.repeat(32),
    };
    const execute = transactions.execute.bind(transactions);
    vi.spyOn(transactions, 'execute').mockImplementationOnce(async (work) =>
      execute(async (tx) => {
        const result = await work(tx);
        NocoBaseTransactionManager.asTransaction(tx)?.afterCommit(() => {
          throw new Error('lost commit response');
        });
        return result;
      }),
    );
    const outcome = await Promise.allSettled([original ? forward.execute(batch) : upload.execute(input)]);
    const [stored] = await app.db.sequelize.query('select storage_key from chat_message_attachments order by id');
    expect(stored).toHaveLength(original ? 2 : 1);
    for (const { storage_key } of stored as { storage_key: string }[]) {
      expect(storage.delete).not.toHaveBeenCalledWith(storage_key);
    }
    expect(outcome[0].status).toBe('fulfilled');
    expect(storage.delete).toHaveBeenCalledTimes(1);
    expect(storage.delete).toHaveBeenCalledWith(expect.stringMatching(/^chats\/tmp\//));
    if (original) {
      await forward.execute(batch);
      expect(storage.promote).toHaveBeenCalledTimes(2);
    }
  });

  it('hands a group to a selected active member on dismissal and keeps its history', async () => {
    const users = app.db.getRepository('users');
    const owner = await users.create({ values: { username: 'chat-departing-owner', nickname: 'Owner' } });
    const ownerId = String(owner.get('id'));
    const chats = new NocoBaseChatRepository(plugin);
    const members = new NocoBaseChatMemberRepository(plugin);
    const messages = new NocoBaseChatMessageRepository(plugin);
    const transactions = new NocoBaseTransactionManager(plugin);
    const access = new ChatAccessService(chats, members);
    const joinedAt = new Date('2026-07-17T03:00:00.000Z');
    const handler = new HandleDeletedUser(chats, members, messages, transactions, {
      now: () => new Date('2026-07-17T04:00:00.000Z'),
    });
    const chatId = '940001';
    await transactions.execute(async (transaction) => {
      await chats.create(
        {
          id: chatId,
          type: 'group',
          title: 'Группа',
          directKey: null,
          createdById: ownerId,
          now: joinedAt,
        },
        transaction,
      );
      for (const member of [
        { id: '940011', userId: ownerId, memberName: 'Owner', role: 'owner' },
        { id: '940012', userId: firstUserId, memberName: 'First integration user', role: 'member' },
      ] as const) {
        await members.create({ ...member, chatId, joinedAt, lastReadAt: joinedAt }, transaction);
      }
      await messages.create(
        {
          id: '940021',
          chatId,
          authorId: ownerId,
          authorName: 'Owner',
          text: 'Текст до увольнения',
          messageType: 'text',
          replyToMessageId: null,
          createdAt: joinedAt,
        },
        transaction,
      );
    });
    await expect(handler.transferOptions(ownerId)).resolves.toEqual([
      { chatId, title: 'Группа', candidates: [{ memberId: '940012', name: 'First integration user' }] },
    ]);
    await expect(transactions.execute((transaction) => handler.execute(ownerId, transaction))).rejects.toBeInstanceOf(
      OwnershipTransferConflict,
    );
    await expect(access.requireManager(chatId, ownerId)).resolves.toMatchObject({ member: { role: 'owner' } });
    await transactions.execute(async (transaction) => {
      await handler.execute(ownerId, transaction, [{ chatId, memberId: '940012' }]);
      await users.destroy({ filterByTk: ownerId, transaction: NocoBaseTransactionManager.asTransaction(transaction) });
    });
    await expect(access.requireManager(chatId, firstUserId)).resolves.toMatchObject({ member: { role: 'owner' } });
    await expect(members.findActive(chatId, ownerId)).resolves.toBeNull();
    await expect(messages.findById('940021')).resolves.toMatchObject({
      authorId: null,
      authorName: 'Owner',
      text: 'Текст до увольнения',
    });
  });

  it('enforces chat access, nullable user references, unread counts, and cursor pagination', async () => {
    const chats = new NocoBaseChatRepository(plugin);
    const members = new NocoBaseChatMemberRepository(plugin);
    const messages = new NocoBaseChatMessageRepository(plugin);
    const transactions = new NocoBaseTransactionManager(plugin);
    const joinedAt = new Date('2026-07-17T03:00:00.000Z');

    await transactions.execute(async (transaction) => {
      await chats.create(
        {
          id: '930001',
          type: 'group',
          title: 'Repository integration',
          directKey: null,
          createdById: firstUserId,
          now: joinedAt,
        },
        transaction,
      );
      await members.create(
        {
          id: '930011',
          chatId: '930001',
          userId: firstUserId,
          memberName: 'First integration user',
          role: 'owner',
          joinedAt,
          lastReadAt: joinedAt,
        },
        transaction,
      );
      await members.create(
        {
          id: '930012',
          chatId: '930001',
          userId: secondUserId,
          memberName: 'Second integration user',
          role: 'member',
          joinedAt,
          lastReadAt: joinedAt,
        },
        transaction,
      );
      await messages.create(
        {
          id: '930021',
          chatId: '930001',
          authorId: firstUserId,
          authorName: 'First integration user',
          text: 'First message',
          messageType: 'text',
          replyToMessageId: null,
          createdAt: new Date('2026-07-17T03:01:00.000Z'),
        },
        transaction,
      );
      await messages.create(
        {
          id: '930022',
          chatId: '930001',
          authorId: secondUserId,
          authorName: 'Second integration user',
          text: 'Second message',
          messageType: 'text',
          replyToMessageId: null,
          createdAt: new Date('2026-07-17T03:02:00.000Z'),
        },
        transaction,
      );
      await chats.updateLastMessageAt('930001', new Date('2026-07-17T03:02:00.000Z'), transaction);
    });

    const access = new ChatAccessService(chats, members);
    await expect(access.requireActiveMember('930001', firstUserId)).resolves.toMatchObject({
      chat: { id: '930001' },
    });
    await expect(access.requireActiveMember('930001', '999999999')).rejects.toBeInstanceOf(ChatAccessDeniedError);
    await expect(members.countUnreadChats(firstUserId)).resolves.toBe(1);
    await expect(chats.getListItem('930001', firstUserId)).resolves.toMatchObject({ unreadCount: 1 });

    const newestPage = await messages.list('930001', null, 1, firstUserId);
    expect(newestPage.map((message) => message.id)).toEqual(['930022']);
    const olderPage = await messages.list(
      '930001',
      { createdAt: new Date(newestPage[0].createdAt).toISOString(), id: newestPage[0].id },
      1,
      firstUserId,
    );
    expect(olderPage.map((message) => message.id)).toEqual(['930021']);

    await app.db.getRepository('users').destroy({ filterByTk: secondUserId });
    const deletedMembership = await members.listByChat('930001');
    const deletedAuthorMessage = await messages.findById('930022');
    expect(deletedMembership.find((member) => member.memberName === 'Second integration user')).toMatchObject({
      userId: null,
      deleted: true,
    });
    expect(deletedAuthorMessage).toMatchObject({
      authorId: null,
      authorName: 'Second integration user',
      text: 'Second message',
    });
    await expect(members.countUnreadChats(firstUserId)).resolves.toBe(1);
    await expect(chats.getListItem('930001', firstUserId)).resolves.toMatchObject({ unreadCount: 1 });
    await transactions.execute((transaction) =>
      members.markRead('930001', firstUserId, new Date(newestPage[0].createdAt), transaction),
    );
    await expect(members.countUnreadChats(firstUserId)).resolves.toBe(0);
    await expect(chats.getListItem('930001', firstUserId)).resolves.toMatchObject({ unreadCount: 0 });
  });

  describe('concurrent changes to a group', () => {
    const chatId = '950001';
    let ownerId: string;
    let chats: NocoBaseChatRepository;
    let members: NocoBaseChatMemberRepository;

    beforeEach(async () => {
      const owner = await app.db
        .getRepository('users')
        .create({ values: { username: 'chat-owner-' + randomUUID().slice(0, 8), nickname: 'Owner' } });
      ownerId = String(owner.get('id'));
    });

    beforeAll(() => {
      chats = new NocoBaseChatRepository(plugin);
      members = new NocoBaseChatMemberRepository(plugin);
      const handler = new HandleDeletedUser(
        chats,
        members,
        new NocoBaseChatMessageRepository(plugin),
        new NocoBaseTransactionManager(plugin),
        { now: () => new Date() },
      );
      new ChatUserHooks(plugin, handler).register();
    });

    async function createGroup(transaction: Transaction) {
      const joinedAt = new Date();
      await chats.create(
        { id: chatId, type: 'group', title: 'Новая группа', directKey: null, createdById: ownerId, now: joinedAt },
        transaction,
      );
      await members.create(
        { id: '950011', chatId, userId: ownerId, memberName: 'Owner', role: 'owner', joinedAt, lastReadAt: joinedAt },
        transaction,
      );
      await members.create(
        {
          id: '950012',
          chatId,
          userId: firstUserId,
          memberName: 'Member',
          role: 'member',
          joinedAt,
          lastReadAt: joinedAt,
        },
        transaction,
      );
    }

    async function waitForBlockedTransaction(transaction: Transaction) {
      await vi.waitFor(
        async () => {
          const [rows] = await app.db.sequelize.query(
            'SELECT EXISTS (SELECT 1 FROM pg_locks WHERE NOT granted AND pg_backend_pid() = ANY(pg_blocking_pids(pid))) AS waiting',
            { transaction },
          );
          expect(rows).toEqual([{ waiting: true }]);
        },
        { timeout: 5000 },
      );
    }

    it('does not block a reader of the message while deletion waits for the chat lock', async () => {
      const messages = new NocoBaseChatMessageRepository(plugin);
      const action = new DeleteChatMessage(
        new ChatAccessService(chats, members),
        messages,
        new NocoBaseTransactionManager(plugin),
        { now: () => new Date() },
      );
      const messageId = '950021';
      await app.db.sequelize.transaction(async (transaction) => {
        await createGroup(transaction);
        await messages.create(
          {
            id: messageId,
            chatId,
            authorId: ownerId,
            authorName: 'Owner',
            text: 'Сообщение',
            messageType: 'text',
            replyToMessageId: null,
            createdAt: new Date(),
          },
          transaction,
        );
      });
      await expect(action.execute(messageId, firstUserId)).rejects.toBeInstanceOf(MessageDeleteForbiddenError);
      let deletion: Promise<unknown> | undefined;
      try {
        await app.db.sequelize.transaction(async (transaction) => {
          await new ChatAccessService(chats, members).requireActiveMember(chatId, firstUserId, transaction);
          deletion = action.execute(messageId, ownerId).catch((error: unknown) => error);
          await waitForBlockedTransaction(transaction);
          await app.db.sequelize.query('SELECT id FROM chat_messages WHERE id = :messageId FOR UPDATE NOWAIT', {
            transaction,
            replacements: { messageId },
          });
        });
      } finally {
        await deletion;
      }
      expect(await deletion).toBeUndefined();
      await expect(messages.findById(messageId)).resolves.toMatchObject({ text: null, deletedById: ownerId });
      await expect(action.execute(messageId, ownerId)).rejects.toBeInstanceOf(MessageAlreadyDeletedError);
    });

    it('refuses dismissal when the concurrent group creation commits with this employee as sole owner', async () => {
      let dismissal: Promise<unknown> | undefined;
      await app.db.sequelize.transaction(async (transaction) => {
        await createGroup(transaction);
        dismissal = app.db
          .getRepository('users')
          .destroy({ filterByTk: ownerId })
          .catch((error: unknown) => error);
        // Release the FK lock only after PostgreSQL confirms that the dismissal is waiting for this transaction.
        await waitForBlockedTransaction(transaction);
      });
      expect(await dismissal).toMatchObject({ status: 409 });
      await expect(new ChatAccessService(chats, members).requireManager(chatId, ownerId)).resolves.toMatchObject({
        member: { role: 'owner' },
      });
    });

    it('refuses dismissal without leaking SQL when another transaction holds the group lock', async () => {
      await app.db.sequelize.transaction(createGroup);
      const users = app.db.getRepository('users');
      await app.db.sequelize.transaction(async (transaction) => {
        await app.db.sequelize.query('SELECT id FROM chats WHERE id = :chatId FOR UPDATE', {
          replacements: { chatId },
          transaction,
        });
        await expect(
          app.db.sequelize.transaction(async (other) => {
            await app.db.sequelize.query("SET LOCAL statement_timeout = '2s'", { transaction: other });
            await users.destroy({ filterByTk: ownerId, transaction: other });
          }),
        ).rejects.toMatchObject({ status: 409, statusCode: 409, message: 'Чат обновляется. Повторите увольнение.' });
      });
      expect(await users.findOne({ filterByTk: ownerId })).toBeTruthy();
      await expect(new ChatAccessService(chats, members).requireManager(chatId, ownerId)).resolves.toMatchObject({
        member: { role: 'owner' },
      });
    });
  });
});
