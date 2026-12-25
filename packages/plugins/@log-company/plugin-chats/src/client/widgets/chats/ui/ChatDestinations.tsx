/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { Empty, Flex, Radio, Typography } from 'antd';
import React from 'react';
import { ChatAvatar, type ChatListItem } from '../../../entities/chat';

interface Props {
  choices: ChatListItem[];
  destination?: string;
  sending: boolean;
  setDestination(id: string): void;
}

export function ChatDestinations({ choices, destination, sending, setDestination }: Props) {
  return (
    <>
      {!choices.length ? (
        <Empty description="Нет других доступных чатов" />
      ) : (
        <Radio.Group
          aria-label="Чат получателя"
          value={destination}
          disabled={sending}
          onChange={(event) => setDestination(event.target.value)}
          style={{ width: '100%', maxHeight: '45dvh', overflowY: 'auto', marginTop: 12 }}
        >
          {choices.map((chat) => (
            <Radio key={chat.id} value={chat.id} style={{ display: 'flex', padding: '8px 4px' }}>
              <Flex gap={12} align="center">
                <ChatAvatar
                  size={38}
                  group={chat.type === 'group'}
                  identity={chat.type === 'group' ? chat.id : chat.peerId}
                  name={chat.title}
                />
                <Typography.Text style={{ overflowWrap: 'anywhere' }}>{chat.title}</Typography.Text>
              </Flex>
            </Radio>
          ))}
        </Radio.Group>
      )}
    </>
  );
}
