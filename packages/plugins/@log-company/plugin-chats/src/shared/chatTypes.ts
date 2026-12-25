/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

export type ChatType = 'direct' | 'group';
export type ChatMemberRole = 'owner' | 'admin' | 'member';
export type ChatMessageType = 'text' | 'system' | 'file';
export type SystemMessageKey = 'memberAdded' | 'memberRemoved' | 'memberLeft' | 'groupTitleChanged';

export interface SystemMessageEvent {
  key: SystemMessageKey;
  actorName: string;
  subjectName?: string;
  title?: string;
}

export interface LastChatMessage<TDate = string> {
  authorId?: string | null;
  text: string | null;
  authorName: string;
  createdAt: TDate;
  deleted: boolean;
  messageType: ChatMessageType;
  systemEvent: SystemMessageEvent | null;
}

export interface ChatListItem<TDate = string> {
  peerId?: string | null;
  id: string;
  type: ChatType;
  title: string;
  unavailable: boolean;
  lastMessage: LastChatMessage<TDate> | null;
  unreadCount: number;
  updatedAt: TDate;
}

export interface ChatMember<TDate = string> {
  id: string;
  userId: string | null;
  memberName: string;
  role: ChatMemberRole;
  joinedAt: TDate;
  leftAt: TDate | null;
  lastReadAt: TDate | null;
  isMuted: boolean;
  deleted: boolean;
}

export interface ChatDetails<TDate = string> extends ChatListItem<TDate> {
  members: ChatMember<TDate>[];
  currentRole: ChatMemberRole;
  canManageMembers: boolean;
  canDeleteChat: boolean;
}

export type ChatFileLink = { name?: string; size?: number; canDownload?: boolean };

export interface ChatForwardItem {
  textOnly?: boolean;
  messageId: string;
  /** Omit to include the entire message. An explicit list forwards only those files. */
  attachmentIds?: string[];
}

export interface ChatAttachment {
  id: string;
  fileName: string;
  mimeType: string;
  size: number;
}

export interface ChatQuote {
  authorId: string | null;
  authorName: string;
  text: string | null;
  deleted: boolean;
}

export interface ChatMessage<TDate = string> {
  id: string;
  chatId: string;
  authorId: string | null;
  authorName: string;
  text: string | null;
  messageType: ChatMessageType;
  systemEvent: SystemMessageEvent | null;
  replyToMessageId: string | null;
  reply?: ChatQuote | null;
  forwardedFrom?: string | null;
  links?: ChatFileLink[];
  discussion?: { label?: string; author?: string };
  createdAt: TDate;
  deletedAt: TDate | null;
  deletedById: string | null;
  attachments: ChatAttachment[];
  canDelete: boolean;
}

export interface MessagePage<TDate = string> {
  items: ChatMessage<TDate>[];
  nextCursor: string | null;
}

export interface ChatUser {
  id: string;
  name: string;
}
