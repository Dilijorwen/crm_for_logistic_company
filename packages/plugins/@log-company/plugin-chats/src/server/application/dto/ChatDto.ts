/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type {
  ChatAttachment,
  ChatDetails,
  ChatListItem,
  ChatMember,
  ChatMessage,
  ChatType,
  ChatUser,
  LastChatMessage,
  MessagePage,
} from '../../../shared/chatTypes';

// Dates are serialized as strings at the HTTP boundary.
type Timestamp = Date | string;

export interface ChatRecord {
  id: string;
  type: ChatType;
  title: string | null;
  directKey: string | null;
  createdById: string | null;
  createdAt: Timestamp;
  updatedAt: Timestamp;
  lastMessageAt: Timestamp | null;
  deletedAt: Timestamp | null;
}

export type ChatMemberDto = ChatMember<Timestamp>;
export type ChatAttachmentDto = ChatAttachment;
export type ChatMessageDto = ChatMessage<Timestamp>;
export type LastChatMessageDto = LastChatMessage<Timestamp>;
export type ChatListItemDto = ChatListItem<Timestamp>;
export type ChatDetailsDto = ChatDetails<Timestamp>;
export type MessagePageDto = MessagePage<Timestamp>;
export type ChatUserDto = ChatUser;
