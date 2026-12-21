/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { predicate } from '@nocobase/acl';
import type { Context, Next } from '@nocobase/actions';
import type { Plugin } from '@nocobase/server';
import { isDeepStrictEqual } from 'node:util';
import type { ChatLogger } from '../../application/ports/ChatLogger';
import type { FileTypeDetector } from '../../application/ports/FileTypeDetector';
import type { ChatActions } from './ChatActions';
import { ChatAttachmentsController } from './ChatAttachmentsController';
import { ChatHttpSupport } from './ChatHttpSupport';
import { ChatMessagesController } from './ChatMessagesController';
import { ChatsController } from './ChatsController';
import { ChatOwnershipController } from './ChatOwnershipController';

type ChatHandler = (context: Context, next: Next) => Promise<void>;

function isDefaultOwnerFilter(filter: unknown) {
  const own = predicate.own.filter;
  return isDeepStrictEqual(filter, own) || isDeepStrictEqual(filter, { $or: [own] });
}

export class ChatController {
  constructor(
    private readonly plugin: Plugin,
    private readonly chatActions: ChatActions,
    private readonly fileTypes: FileTypeDetector,
    private readonly logger: ChatLogger,
  ) {}

  register(): void {
    const http = new ChatHttpSupport(this.logger);
    const chats = new ChatsController(this.chatActions, http);
    const messages = new ChatMessagesController(this.chatActions, http);
    const attachments = new ChatAttachmentsController(this.chatActions, http, this.fileTypes, this.logger);

    const ownership = new ChatOwnershipController(this.plugin, this.chatActions.handleDeletedUser);
    this.registerResource('chats', { ...chats.actions, ownershipTransfers: ownership.options });
    this.registerResource('chatMessages', messages.actions);
    this.registerResource('chatAttachments', attachments.actions);

    // NocoBase applies view:own even to loggedIn handlers. These reads use active membership, not createdById.
    const { acl } = this.plugin.app;
    const membershipReads = new Map([
      ['chats:list', chats.actions.list],
      ['chats:get', chats.actions.get],
      ['chatMessages:list', messages.actions.list],
    ]);
    acl.use(
      async (context: Context, next: Next) => {
        const { action, permission, state } = context;
        const handler = membershipReads.get(action.resourceName + ':' + action.actionName);
        if (handler && state.currentUser && permission?.skip && action.getHandler?.() === handler) {
          const params = permission.can?.params;
          const roles = state.currentRoles?.length ? state.currentRoles : [state.currentRole];
          if (
            params?.filter &&
            isDefaultOwnerFilter(params.filter) &&
            roles.every((name: string) => {
              const role = acl.getRole(name);
              return role && !role.getResource(action.resourceName);
            })
          ) {
            delete params.filter;
          }
        }
        await next();
      },
      { tag: 'log-company.chat-membership', after: 'allow-manager', before: 'core' },
    );
  }

  private registerResource(name: string, actions: Record<string, ChatHandler>) {
    const { resourceManager, acl } = this.plugin.app;
    const actionNames = Object.keys(actions);
    resourceManager.define({ name, actions: { ...actions } });
    acl.allow(name, actionNames, 'loggedIn');
  }
}
