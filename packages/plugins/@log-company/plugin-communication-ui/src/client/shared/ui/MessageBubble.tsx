/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { CheckOutlined, EllipsisOutlined, ShareAltOutlined } from '@ant-design/icons';
import { Button, Dropdown, Flex, Typography, theme, type MenuProps } from 'antd';
import dayjs from 'dayjs';
import React from 'react';
import { actionMenuStyle } from './actionMenuStyle';
import { authorColor, MessageAvatar } from './MessageAvatar';

interface BubbleProps {
  own: boolean;
  authorId?: string | null;
  authorName?: string;
  source?: string;
  createdAt?: string;
  text?: React.ReactNode;
  forwardedFrom?: string | null;
  quote?: React.ReactNode;
  deletedLabel?: string;
  children?: React.ReactNode;
  actions?: React.ReactNode;
  menu?: MenuProps;
  selected?: boolean;
  onSelect?: () => void;
}

export function SystemMessage({ children }: { children: React.ReactNode }) {
  const { token } = theme.useToken();
  return (
    <Typography.Text type="secondary" style={{ alignSelf: 'center', fontSize: token.fontSizeSM }}>
      {children}
    </Typography.Text>
  );
}

export function MessageBubble({
  own,
  authorName,
  authorId,
  source,
  createdAt,
  text,
  children,
  actions,
  menu,
  quote,
  forwardedFrom,
  deletedLabel,
  selected,
  onSelect,
}: BubbleProps) {
  const { token } = theme.useToken();
  const [buttonMenuOpen, setButtonMenuOpen] = React.useState(false);
  const time = createdAt ? dayjs(createdAt) : null;
  const hasMenu = !deletedLabel && !onSelect && !!menu?.items?.length;
  const bubble = (
    <div
      onClick={
        onSelect
          ? (event) => {
              if (!(event.target as Element).closest('button,a,input,label,video,audio,.ant-image,.ant-modal'))
                onSelect();
            }
          : undefined
      }
      style={{
        cursor: onSelect ? 'pointer' : undefined,
        outline: selected ? '2px solid ' + token.colorPrimary : undefined,
        maxWidth: 'min(720px, 100%)',
        minWidth: 0,
        padding: '10px 15px',
        boxSizing: 'border-box',
        borderRadius: own ? '16px 16px 4px 16px' : '16px 16px 16px 4px',
        background: own
          ? 'color-mix(in srgb, ' + token.colorPrimaryBg + ' 84%, ' + token.colorPrimary + ' 16%)'
          : token.colorBgContainer,
        color: token.colorText,
        boxShadow: token.boxShadowTertiary,
        overflowWrap: 'anywhere',
        fontSize: 16,
        lineHeight: 1.5,
        display: 'flow-root',
      }}
    >
      {authorName && (
        <div
          style={{
            fontWeight: 650,
            fontSize: 14,
            color: authorColor(token, authorId || authorName).color,
            marginBottom: 3,
          }}
        >
          <span>{own ? 'Вы' : authorName}</span>
          {source && (
            <span style={{ color: token.colorTextSecondary, fontSize: 13, fontWeight: 400 }}> · {source}</span>
          )}
        </div>
      )}
      {deletedLabel ? (
        <Typography.Text italic type="secondary">
          {deletedLabel}
        </Typography.Text>
      ) : (
        <>
          {forwardedFrom && (
            <Flex align="center" gap={6} style={{ color: token.colorTextSecondary, fontSize: 14, marginBottom: 4 }}>
              <ShareAltOutlined />
              Переслано · {forwardedFrom}
            </Flex>
          )}
          {quote && <div style={{ marginBottom: 6 }}>{quote}</div>}
          {text && <span style={{ whiteSpace: 'pre-wrap' }}>{text}</span>}
          {children}
        </>
      )}
      {time?.isValid() && (
        <time
          dateTime={createdAt}
          title={time.format('DD.MM.YYYY HH:mm:ss')}
          style={{
            display: 'inline-flex',
            gap: 4,
            alignItems: 'center',
            float: 'right',
            margin: '5px 0 -2px 14px',
            fontSize: 13,
            color: token.colorTextSecondary,
          }}
        >
          {time.format('HH:mm')}
          {own && !deletedLabel && <CheckOutlined aria-label="Отправлено" style={{ color: token.colorPrimaryText }} />}
        </time>
      )}
    </div>
  );
  return (
    <Flex
      align="center"
      gap={6}
      style={{
        flexDirection: own ? 'row-reverse' : 'row',
        alignSelf: own ? 'flex-end' : 'flex-start',
        maxWidth: '100%',
        minWidth: 0,
      }}
    >
      {authorName && !own && (
        <div style={{ alignSelf: 'flex-end', flexShrink: 0 }}>
          <MessageAvatar name={authorName} identity={authorId} size={34} />
        </div>
      )}
      {hasMenu ? (
        <>
          <Dropdown overlayStyle={actionMenuStyle} menu={menu} trigger={['contextMenu']}>
            {bubble}
          </Dropdown>
          <Dropdown
            overlayStyle={actionMenuStyle}
            menu={menu}
            trigger={['click']}
            placement={own ? 'bottomRight' : 'bottomLeft'}
            open={buttonMenuOpen}
            onOpenChange={setButtonMenuOpen}
            autoFocus
          >
            <Button
              type="text"
              aria-label="Действия с сообщением"
              aria-haspopup="menu"
              aria-expanded={buttonMenuOpen}
              onContextMenu={(event) => {
                // Ant Design anchors all triggers to the pointer when contextMenu is included, even on Enter.
                event.preventDefault();
                setButtonMenuOpen(true);
              }}
              icon={<EllipsisOutlined style={{ fontSize: 20 }} />}
              style={{ color: token.colorTextSecondary, flexShrink: 0 }}
            />
          </Dropdown>
        </>
      ) : (
        bubble
      )}
      {!deletedLabel && actions}
    </Flex>
  );
}
