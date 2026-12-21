/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { ACL, predicate } from '@nocobase/acl';
import type { Context } from '@nocobase/actions';
import { ResourceManager } from '@nocobase/resourcer';
import type { Plugin } from '@nocobase/server';
import { describe, expect, it, vi } from 'vitest';
import { ChatAccessDeniedError } from '../../../domain/chat/ChatErrors';
import type { ChatActions } from '../ChatActions';
import { ChatController } from '../ChatController';

function setup() {
  const acl = new ACL();
  acl.setAvailableAction('view', { aliases: ['get', 'list'] });
  acl.define({ role: 'member', strategy: { actions: ['view:own'] } });
  acl.define({ role: 'second', strategy: { actions: ['view:own'] } });
  acl.define({ role: 'restricted', actions: { 'chats:list': predicate.own } });
  const resourceManager = new ResourceManager({ prefix: '/api' });
  const generic = vi.fn();
  resourceManager.registerActionHandler('create', generic);
  resourceManager.define({ name: 'chat_messages', actions: { list: generic } });
  const getUserChats = vi.fn().mockResolvedValue([{ id: '84' }]);
  const getChat = vi.fn().mockRejectedValue(new ChatAccessDeniedError());
  const getMessages = vi.fn().mockResolvedValue({ items: [] });
  const actions = {
    getUserChats: { execute: getUserChats },
    getChat: { execute: getChat },
    getMessages: { execute: getMessages },
  } as unknown as ChatActions;
  const plugin = { app: { acl, resourceManager } } as unknown as Plugin;
  new ChatController(plugin, actions, { detect: vi.fn() }, { warn: vi.fn(), error: vi.fn() }).register();

  async function request(resource: string, operation: string, role = 'member', currentRoles = [role]) {
    const action = resourceManager.getAction(resource, operation).clone();
    action.actionName = operation;
    action.resourceName = resource;
    const context = {
      action,
      state: { currentUser: role === 'anonymous' ? null : { id: '27' }, currentRole: role, currentRoles },
      query: { chatId: '84' },
      t: (key: string) => key,
      throw(status: number, message: string) {
        throw Object.assign(new Error(message), { status });
      },
    } as unknown as Context;
    await acl.middleware()(context, () => action.getHandler()(context, async () => {}));
    return context.body;
  }
  return { request, acl, getChat, getUserChats, getMessages, generic };
}

describe('chat membership and NocoBase ACL', () => {
  it('lets the default member role read its own conversations via the chat use cases', async () => {
    const { request, getUserChats, getMessages, acl } = setup();
    await expect(request('chats', 'list')).resolves.toEqual([{ id: '84' }]);
    expect(getUserChats).toHaveBeenCalledWith('27');
    await expect(request('chatMessages', 'list')).resolves.toEqual({ items: [] });
    expect(getMessages).toHaveBeenCalledWith(expect.objectContaining({ actorId: '27', chatId: '84' }));
    expect(acl.can({ role: 'member', resource: 'chats', action: 'list' })?.params).toEqual(predicate.own);
  });

  it('combines default member roles without relaxing explicit access scopes', async () => {
    const { request, getUserChats } = setup();
    await expect(request('chats', 'list', 'member', ['member', 'second'])).resolves.toEqual([{ id: '84' }]);
    await expect(request('chats', 'list', 'member', ['member', 'restricted'])).rejects.toMatchObject({ status: 403 });
    expect(getUserChats).toHaveBeenCalledOnce();
  });

  it('keeps the membership check for someone else’s conversation', async () => {
    const { request, getChat } = setup();
    await expect(request('chats', 'get')).rejects.toMatchObject({ status: 403 });
    expect(getChat).toHaveBeenCalledWith('84', '27');
  });

  it('preserves explicit role filters, guest restrictions and generic action permissions', async () => {
    const { request, getUserChats, generic } = setup();
    await expect(request('chats', 'list', 'anonymous')).rejects.toMatchObject({ status: 403 });
    await expect(request('chats', 'list', 'restricted')).rejects.toMatchObject({ status: 403 });
    await expect(request('chat_messages', 'list')).rejects.toMatchObject({ status: 403 });
    await expect(request('chats', 'create')).rejects.toMatchObject({ status: 403 });
    expect(getUserChats).not.toHaveBeenCalled();
    expect(generic).not.toHaveBeenCalled();
  });
});
