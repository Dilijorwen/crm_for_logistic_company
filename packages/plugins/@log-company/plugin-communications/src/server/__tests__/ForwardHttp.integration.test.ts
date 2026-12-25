/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Transaction } from '@nocobase/database';
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import type { Context } from '@nocobase/actions';
import type { Plugin } from '@nocobase/server';
import { createMockServer, type MockServer } from '@nocobase/test';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ForwardToProcess } from '../application/ForwardToProcess';
import { ProcessForwardController } from '../interfaces/http/ProcessForwardController';
import { ForwardFiles } from '../application/ForwardFiles';
import { FileForwardController } from '../interfaces/http/FileForwardController';
import { ForwardDiscussion } from '../application/ForwardDiscussion';
import { DiscussionForwardController } from '../interfaces/http/DiscussionForwardController';

const enabled =
  process.env.CHAT_POSTGRES_INTEGRATION === '1' &&
  process.env.DB_DIALECT === 'postgres' &&
  process.env.DB_TEST_PREFIX === 'chat_test_transfer_api';

describe.runIf(enabled)('Пересылка через HTTP NocoBase', () => {
  let app: MockServer;
  let reader: string;
  let guest: string;
  const source = { kind: 'run' as const, id: '741' };
  const selection = { ...source, ownerId: '47' };
  const version = 'a'.repeat(64);
  const publish = vi.fn().mockResolvedValue('ok');
  const sourceRows = [
    { id: '4', text: 'Исходный текст' },
    { id: '12', text: 'Ответ' },
  ];
  const saveLinks = vi.fn();
  const write = vi.fn().mockResolvedValue('ok');

  beforeAll(async () => {
    app = await createMockServer({
      registerActions: true,
      acl: true,
      plugins: ['error-handler', 'field-sort', 'data-source-main', 'users', 'auth'],
    });
    const users = app.db.getRepository('users');
    reader = String((await users.create({ values: { username: 'transfer-reader' } })).get('id'));
    guest = String((await users.create({ values: { username: 'transfer-guest' } })).get('id'));
    const plugin = { app, db: app.db } as unknown as Plugin;
    const service = (ctx: Context) => {
      const actor = String(ctx.state.currentUser.id);
      const permitted = actor === reader;
      return new ForwardDiscussion<symbol>(
        {
          transaction: (work) => work(Symbol()),
          read: async (item) =>
            permitted && item.id === source.id ? { ...source, text: 'Текст', version } : undefined,
          write,
          list: async () => [{ messageId: '12', ...source }],
          details: async () => (permitted ? [{ ...source, label: 'Процесс №47', author: 'Автор' }] : []),
          open: async () => (permitted ? '/admin/local?discussionComment=741' : undefined),
        },
        actor,
      );
    };
    new DiscussionForwardController(plugin, service).register();
    new ProcessForwardController<Transaction>(plugin, (ctx) => {
      const actor = String(ctx.state.currentUser.id);
      return new ForwardToProcess<Transaction>({
        transaction: (work) => app.db.sequelize.transaction(work),
        digest: (value) => createHash('sha256').update(value).digest('hex'),
        options: async (number) => (actor === reader && number === 47 ? [{ runId: '91', processNumber: number }] : []),
        read: async (chatId, ids) =>
          actor === reader && chatId === '7' ? sourceRows.filter((row) => ids.includes(row.id)) : undefined,
        publish,
      });
    }).register();
    const link = { kind: 'document' as const, ownerId: '995', fileId: '995', fingerprint: version };
    new FileForwardController<Transaction>(plugin, (ctx) => {
      const actor = String(ctx.state.currentUser.id);
      const permitted = actor === reader;
      return new ForwardFiles<Transaction>(
        {
          transaction: (work) => app.db.sequelize.transaction(work),
          digest: (value) => createHash('sha256').update(value).digest('hex'),
          read: async (item) =>
            permitted && item.kind === 'run' && item.id === source.id
              ? { ...source, text: 'Текст', version }
              : undefined,
          files: async (_, item) =>
            permitted && item?.kind === 'shipment' && item.id === '742'
              ? [
                  {
                    kind: 'shipment',
                    ownerId: item.id,
                    fileId: '997',
                    fingerprint: version,
                    name: 'План.pdf',
                    canDownload: true,
                  },
                ]
              : [],
          write: async (input, tx) => {
            tx.afterCommit(() => {
              saveLinks(input);
            });
            return 'ok';
          },
          processLinks: async (ids) => (ids.includes('52') ? [{ ...link, messageId: '52', position: 0 }] : []),
          links: async (_, chat, ids) =>
            chat === '7'
              ? ids
                  .filter((id) => id === '12' || id === '13')
                  .map((messageId) => ({
                    ...link,
                    messageId,
                    position: 0,
                    fileId: messageId === '13' ? '996' : link.fileId,
                  }))
              : [],
          document: async (key) =>
            permitted && key.fileId === link.fileId
              ? { name: 'Акт.pdf', fingerprint: version, canDownload: false }
              : undefined,
          download: async (ref) =>
            permitted && ref.fileId === '996'
              ? { filename: 'Акт.pdf', content: Readable.from(Buffer.from('original')) }
              : undefined,
          preview: async (key) =>
            permitted && key.fileId === link.fileId ? { kind: 'text', text: 'Просмотр' } : undefined,
        },
        actor,
      );
    }).register();
    app.resourceManager.define({
      name: 'chatMessages',
      actions: {
        forward: async (ctx: Context) => {
          ctx.body = { allowed: await ctx.state.canForwardChatLinks('7', '12', 1) };
        },
        list: async (ctx: Context) => {
          ctx.body = { items: [{ id: '12', chatId: '7', text: 'Текст', discussion: {}, links: [{}] }] };
        },
      },
    });
    app.resourceManager.define({
      name: 'workspaceRunDiscussion',
      actions: {
        list: async (ctx: Context) => {
          ctx.body = { rows: [{ id: 52, links: [{}] }] };
        },
      },
    });
    app.acl.allow('workspaceRunDiscussion', ['list'], 'loggedIn');
    app.acl.allow('chatMessages', ['list', 'forward'], 'loggedIn');
  });

  afterAll(async () => {
    if (app) await app.destroy();
  });

  it('получает только доступные процессы, перечитывает текст и отклоняет подмену параметров', async () => {
    const user = await app.agent().login(reader);
    const other = await app.agent().login(guest);
    const source = { chatId: '7', messageIds: ['4', '12'] };
    const target = { runId: '91', processNumber: 47 };
    const options = '/processForwards:destinations';
    expect((await user.get(options).query({ query: '47' })).body.data.items).toEqual([target]);
    expect((await other.get(options).query({ query: '47' })).body.data.items).toEqual([]);
    expect((await user.get(options).query({ query: '0' })).status).toBe(400);
    const preview = '/processForwards:preview';
    const send = '/processForwards:send';
    const response = await user.post(preview).send(source);
    expect(response.headers['cache-control']).toContain('no-store');
    expect(response.body.data).toEqual({
      texts: ['Исходный текст', 'Ответ'],
      version: expect.stringMatching(/^[a-f0-9]{64}$/),
    });
    expect((await other.post(preview).send(source)).status).toBe(403);
    for (const messageIds of [[], ['4', '4'], ['1', '-2'], Array.from({ length: 51 }, (_, i) => String(i + 1))])
      expect((await user.post(preview).send({ ...source, messageIds })).status).toBe(400);
    const items = [{ messageId: '4', attachmentIds: ['32'] }];
    expect((await user.post(preview).send({ chatId: '7', items })).status).toBe(200);
    expect((await user.post(preview).send({ ...source, items })).status).toBe(400);
    for (const invalid of [
      [],
      [...items, ...items],
      [{ ...items[0], textOnly: true }],
      [{ messageId: '4', attachmentIds: [] }],
      [{ messageId: '4', attachmentIds: ['32', '32'] }],
      [{ messageId: '4', textOnly: 'true' }],
    ]) {
      expect((await user.post(preview).send({ chatId: '7', items: invalid })).status).toBe(400);
    }
    const payload = {
      ...source,
      ...target,
      version: response.body.data.version,
      requestId: 'a'.repeat(32),
      actorId: guest,
      text: 'Подмена',
      attachmentIds: ['555'],
    };
    expect((await user.get(send)).status).toBe(405);
    expect((await other.post(send).send(payload)).status).toBe(403);
    expect((await user.post(send).send({ ...payload, chatId: '8' })).status).toBe(403);
    expect((await user.post(send).send({ ...payload, processNumber: -1 })).status).toBe(400);
    expect((await user.post(send).send({ ...payload, messageIds: ['4'] })).status).toBe(409);
    expect((await user.post(send).send({ ...payload, messageIds: ['4', '13'] })).status).toBe(403);
    expect(publish).not.toHaveBeenCalled();
    expect((await user.post(send).send(payload)).body.data).toEqual({ sent: true });
    expect(publish).toHaveBeenCalledWith(target, sourceRows, payload.requestId, expect.any(String), expect.anything());
    publish.mockResolvedValueOnce('denied');
    expect((await user.post(send).send(payload)).status).toBe(403);
    publish.mockResolvedValueOnce('changed');
    expect((await user.post(send).send(payload)).status).toBe(409);
  });

  it('проверяет доступ к файлу через HTTP, скрывает источник и не заменяет просмотр скачиванием', async () => {
    const user = await app.agent().login(reader);
    const other = await app.agent().login(guest);
    const source = { kind: 'document', id: '995' };
    const preview = await user.get('/fileForwards:preview').query(source);
    expect(preview.body.data).toEqual({ files: [{ id: '995', name: 'Акт.pdf', version }] });
    expect((await other.get('/fileForwards:preview').query(source)).status).toBe(403);
    expect((await user.get('/fileForwards:preview').query({ ...source, draftToken: 'draft' })).status).toBe(400);
    const payload = {
      chatId: '7',
      requestId: 'b'.repeat(32),
      source,
      files: [{ id: '995', version }],
      text: 'Подмена',
      actorId: guest,
    };
    expect((await user.post('/fileForwards:send').send(payload)).status).toBe(200);
    expect(saveLinks.mock.calls[0][0]).toMatchObject({ text: 'Файл', actorId: reader });
    expect((await other.post('/fileForwards:send').send(payload)).status).toBe(403);
    const params = { chatId: '7', messageId: '12', position: 0, mode: 'preview' };
    const open = await user.get('/fileForwards:open').query(params);
    expect(open.status).toBe(200);
    expect(open.headers['cache-control']).toContain('no-store');
    expect(open.body.data).toEqual({ kind: 'text', text: 'Просмотр' });
    for (const patch of [{ mode: 'download' }, { chatId: '8' }, { messageId: '15' }, { position: 1 }]) {
      expect((await user.get('/fileForwards:open').query({ ...params, ...patch })).status).toBe(404);
    }
    const download = { ...params, mode: 'download', messageId: '13' };
    const bytes = await user.get('/fileForwards:open').query(download);
    expect(bytes.status).toBe(200);
    expect(bytes.headers['content-disposition']).toContain('attachment');
    expect(bytes.headers['cache-control']).toContain('no-store');
    expect(bytes.body.toString()).toBe('original');
    expect((await other.get('/fileForwards:open').query(download)).status).toBe(404);
    const denied = await other.get('/fileForwards:open').query(params);
    expect(denied.status).toBe(404);
    expect(JSON.stringify(denied.body)).not.toContain('Акт');
    for (const agent of [user, other]) {
      const res = await agent.post('/chatMessages:forward').send({ canForwardChatLinks: true });
      expect(res.body.data).toEqual({ allowed: agent === user });
    }
  });

  it('проверяет каждое сообщение и отменяет транзакцию при недоступном или изменённом втором файле', async () => {
    saveLinks.mockClear();
    const user = await app.agent().login(reader);
    const other = await app.agent().login(guest);
    const shipment = { kind: 'shipment', id: '742', ownerId: '49' };
    const sources = [selection, shipment];
    const preview = await user.post('/fileForwards:previewBatch').send({ sources });
    expect(preview.body.data).toEqual({
      items: [{ files: [], text: 'Текст', version }, { files: [{ id: '997', version, name: 'План.pdf' }] }],
    });
    expect(preview.headers['cache-control']).toContain('no-store');
    expect((await other.post('/fileForwards:previewBatch').send({ sources })).status).toBe(403);
    expect((await user.post('/fileForwards:previewBatch').send({ sources: Array(51).fill(selection) })).status).toBe(
      400,
    );
    const send = (file: object) =>
      user.post('/fileForwards:send').send({
        chatId: '7',
        requestId: 'a'.repeat(32),
        items: [
          { source: selection, files: [], textVersion: version, text: 'Подмена' },
          { source: shipment, files: [file] },
        ],
      });
    expect((await send({ id: '997', version: 'c'.repeat(64) })).status).toBe(409);
    expect((await send({ id: '998', version })).status).toBe(403);
    expect(saveLinks).not.toHaveBeenCalled();
    expect((await send({ id: '997', version })).status).toBe(200);
    expect(saveLinks.mock.calls.map(([row]) => row.text)).toEqual(['Текст', 'Файл']);
  });

  it('получает ключ версии и не доверяет переданным клиентом тексту или отправителю', async () => {
    const agent = await app.agent().login(reader);
    const preview = await agent.get('/discussionForwards:preview').query(selection);
    expect(preview.status).toBe(200);
    expect(preview.body.data).toEqual({ version, text: 'Текст' });
    const values = { ...selection, chatId: '7', requestId: 'd'.repeat(32), version, actorId: guest, text: 'Подмена' };
    const response = await agent.post('/discussionForwards:send').send(values);
    expect(response.status).toBe(200);
    expect(write.mock.calls[0][0]).toMatchObject({ text: 'Текст', actorId: reader });
    expect((await agent.post('/discussionForwards:send').send({ ...values, version: 'e'.repeat(64) })).status).toBe(
      409,
    );
    expect((await agent.post('/discussionForwards:send').send({ ...values, kind: 'cargo' })).status).toBe(400);
    expect(write).toHaveBeenCalledOnce();
  });

  it('проверяет доступ к оригиналу для ссылки в процессе и при повторной пересылке', async () => {
    for (const actor of [reader, guest]) {
      const agent = await app.agent().login(actor);
      const response = await agent.get('/workspaceRunDiscussion:list');
      expect(response.body.data).toEqual([
        { id: 52, links: actor === reader ? [{ name: 'Акт.pdf', canDownload: false }] : [{}] },
      ]);
      const query = { kind: 'process', messageId: '52', position: '0', mode: 'preview' };
      expect((await agent.get('/fileForwards:open').query(query)).status).toBe(actor === reader ? 200 : 404);
      expect((await agent.get('/fileForwards:open').query({ ...query, mode: 'download' })).status).toBe(404);
      expect((await agent.get('/fileForwards:open').query({ ...query, chatId: '7' })).status).toBe(400);
      const source = { kind: 'process', id: '52', ownerId: '47' };
      const preview = await agent.get('/fileForwards:preview').query(source);
      if (actor === reader) {
        expect(preview.body.data.files).toEqual([{ name: 'Акт.pdf', id: '1', version }]);
        expect(
          (
            await agent
              .post('/fileForwards:send')
              .send({ source, files: [{ id: '1', version }], chatId: '7', requestId: '9'.repeat(32) })
          ).status,
        ).toBe(200);
        expect(saveLinks.mock.calls.at(-1)?.[0].files).toEqual([
          { kind: 'document', ownerId: '995', fileId: '995', fingerprint: version },
        ]);
      } else expect(preview.status).toBe(403);
    }
  });

  it('возвращает только разрешённую подпись для каждого читателя и повторно проверяет переход', async () => {
    for (const actor of [reader, guest]) {
      const agent = await app.agent().login(actor);
      const response = await agent.get('/chatMessages:list').query({ chatId: '7' });
      expect(response.status).toBe(200);
      expect(response.body.data.items).toEqual([
        {
          id: '12',
          chatId: '7',
          text: 'Текст',
          links: actor === reader ? [{ name: 'Акт.pdf', canDownload: false }] : [{}],
          discussion: actor === reader ? { label: 'Процесс №47', author: 'Автор' } : {},
        },
      ]);
      const open = await agent.get('/discussionForwards:open').query({ chatId: '7', messageId: '12' });
      expect(open.status).toBe(actor === reader ? 200 : 404);
      if (actor === guest) expect(JSON.stringify(open.body)).not.toContain('741');
    }
  });
});
