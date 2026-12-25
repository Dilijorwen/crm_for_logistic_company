/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Plugin } from '@nocobase/server';
import type PluginFileStorage from '@log-company/plugin-file-storage';
import { AddChatMembers } from '../application/AddChatMembers';
import { ChatAccessService } from '../application/ChatAccessService';
import { CreateDirectChat } from '../application/CreateDirectChat';
import { CreateGroupChat } from '../application/CreateGroupChat';
import { DeleteChatMessage } from '../application/DeleteChatMessage';
import { DeleteChat } from '../application/DeleteChat';
import { DownloadChatAttachment } from '../application/DownloadChatAttachment';
import { GetChat } from '../application/GetChat';
import { ForwardChatMessage } from '../application/ForwardChatMessage';
import { GetChatMessages } from '../application/GetChatMessages';
import { GetUnreadChatsCount } from '../application/GetUnreadChatsCount';
import { GetUserChats } from '../application/GetUserChats';
import { HandleDeletedUser } from '../application/HandleDeletedUser';
import { LeaveChat } from '../application/LeaveChat';
import { MarkChatAsRead } from '../application/MarkChatAsRead';
import { RemoveChatMember } from '../application/RemoveChatMember';
import { SearchChatUsers } from '../application/SearchChatUsers';
import { SendChatMessage } from '../application/SendChatMessage';
import { UpdateGroupChat } from '../application/UpdateGroupChat';
import { UploadChatAttachments } from '../application/UploadChatAttachments';
import { NodeFileTypeDetector } from '../infrastructure/files/NodeFileTypeDetector';
import { NocoBaseChatLogger } from '../infrastructure/nocobase/NocoBaseChatLogger';
import { NocoBaseIdGenerator } from '../infrastructure/nocobase/NocoBaseIdGenerator';
import { NocoBaseTransactionManager } from '../infrastructure/nocobase/NocoBaseTransactionManager';
import { NocoBaseUserDirectory } from '../infrastructure/nocobase/NocoBaseUserDirectory';
import { SystemClock } from '../infrastructure/nocobase/SystemClock';
import { NocoBaseChatAttachmentRepository } from '../infrastructure/persistence/nocobase/NocoBaseChatAttachmentRepository';
import { NocoBaseChatMemberRepository } from '../infrastructure/persistence/nocobase/NocoBaseChatMemberRepository';
import { NocoBaseChatMessageRepository } from '../infrastructure/persistence/nocobase/NocoBaseChatMessageRepository';
import { NocoBaseChatRepository } from '../infrastructure/persistence/nocobase/NocoBaseChatRepository';
import { MinioChatStorage } from '../infrastructure/storage/minio/MinioChatStorage';
import { ChatUserHooks } from '../interfaces/hooks/ChatUserHooks';
import { ChatController } from '../interfaces/http/ChatController';

import { DiscussionForwards } from '../application/DiscussionForwards';
import { NocoBaseSourceRepository } from '../infrastructure/persistence/nocobase/NocoBaseSourceRepository';

export interface ChatFiles {
  upload: UploadChatAttachments;
  download: DownloadChatAttachment;
  types: NodeFileTypeDetector;
}

export class ChatModule {
  constructor(private readonly plugin: Plugin) {}

  async initialize(): Promise<{
    sendMessage: SendChatMessage;
    files: ChatFiles;
    discussionForwards: DiscussionForwards;
  }> {
    const chats = new NocoBaseChatRepository(this.plugin);
    const members = new NocoBaseChatMemberRepository(this.plugin);
    const messages = new NocoBaseChatMessageRepository(this.plugin);
    const attachments = new NocoBaseChatAttachmentRepository(this.plugin);
    const users = new NocoBaseUserDirectory(this.plugin);
    const transactions = new NocoBaseTransactionManager(this.plugin);
    const clock = new SystemClock();
    const ids = new NocoBaseIdGenerator(this.plugin);
    const fileStorage = this.plugin.app.pm.get<PluginFileStorage>('@log-company/plugin-file-storage');
    const storage = new MinioChatStorage(fileStorage.storage.area('chat-attachments'), (key) =>
      fileStorage.deletionQueue.enqueue('chat-attachments', [key], { currentOnly: true }),
    );
    const logger = new NocoBaseChatLogger(this.plugin);
    const access = new ChatAccessService(chats, members);

    const actions = {
      handleDeletedUser: new HandleDeletedUser(chats, members, messages, transactions, clock),
      createDirect: new CreateDirectChat(chats, members, users, transactions, clock, ids),
      createGroup: new CreateGroupChat(chats, members, users, transactions, clock, ids),
      getUserChats: new GetUserChats(chats),
      getChat: new GetChat(access, chats, members),
      addMembers: new AddChatMembers(access, chats, members, messages, users, transactions, clock, ids),
      removeMember: new RemoveChatMember(access, chats, members, messages, users, transactions, clock, ids),
      leave: new LeaveChat(access, chats, members, messages, users, transactions, clock, ids),
      updateGroup: new UpdateGroupChat(access, chats, messages, users, transactions, clock, ids),
      searchUsers: new SearchChatUsers(users),
      sendMessage: new SendChatMessage(access, chats, messages, users, transactions, clock, ids),
      forwardMessage: new ForwardChatMessage(
        access,
        chats,
        messages,
        attachments,
        users,
        storage,
        logger,
        transactions,
        clock,
        ids,
      ),
      deleteMessage: new DeleteChatMessage(access, messages, transactions, clock),
      deleteChat: new DeleteChat(access, chats, transactions, clock),
      getMessages: new GetChatMessages(access, messages, attachments),
      markRead: new MarkChatAsRead(access, members, transactions, clock, messages),
      unreadCount: new GetUnreadChatsCount(members),
      uploadAttachments: new UploadChatAttachments(
        access,
        chats,
        messages,
        attachments,
        users,
        storage,
        logger,
        transactions,
        clock,
        ids,
      ),
      downloadAttachment: new DownloadChatAttachment(access, attachments, messages, storage, logger),
    };

    const types = new NodeFileTypeDetector();
    new ChatController(this.plugin, actions, types, logger).register();
    new ChatUserHooks(this.plugin, actions.handleDeletedUser).register();
    return {
      discussionForwards: new DiscussionForwards(
        access,
        actions.sendMessage,
        new NocoBaseSourceRepository(this.plugin),
      ),
      sendMessage: actions.sendMessage,
      files: { upload: actions.uploadAttachments, download: actions.downloadAttachment, types },
    };
  }
}
