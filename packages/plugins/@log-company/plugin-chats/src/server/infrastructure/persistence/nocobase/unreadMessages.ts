/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

// Both the badge (EXISTS) and chat list (COUNT) use the active membership alias current_member.
export const UNREAD_MESSAGES_FOR_MEMBER = `
  from chat_messages unread
  where unread.chat_id = current_member.chat_id
    and unread.deleted_at is null
    and unread.created_at > coalesce(current_member.last_read_at, current_member.joined_at)
    and (unread.author_id is null or unread.author_id <> current_member.user_id)
`;
