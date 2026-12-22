/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { theme, Typography } from 'antd';
import React from 'react';
import { authorColor, type ChatMessage } from '../../../entities/chat';
import type { ChatQuote } from '../../../../shared/chatTypes';

export function messageQuote(message: ChatMessage): ChatQuote {
  return {
    authorId: message.authorId,
    authorName: message.authorName,
    text: message.text || message.attachments[0]?.fileName || null,
    deleted: Boolean(message.deletedAt),
  };
}

export function MessageQuote({ quote, currentUserId }: { quote: ChatQuote; currentUserId: string }) {
  const { token } = theme.useToken();
  const color = authorColor(token, quote.authorId || quote.authorName).color;
  return (
    <div
      style={{
        flex: 1,
        minWidth: 0,
        padding: '5px 10px',
        borderInlineStart: '3px solid ' + color,
        background: token.colorFillQuaternary,
        borderRadius: 6,
      }}
    >
      <Typography.Text strong ellipsis style={{ display: 'block', fontSize: 14, color }}>
        {quote.authorId === currentUserId ? 'Вы' : quote.authorName}
      </Typography.Text>
      <Typography.Text ellipsis style={{ display: 'block', fontSize: 14 }}>
        {quote.deleted ? 'Сообщение удалено' : quote.text || 'Вложение'}
      </Typography.Text>
    </div>
  );
}
