/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React from 'react';
import { actionMenuStyle } from './actionMenuStyle';
import { Button, Dropdown, Flex, theme, type MenuProps } from 'antd';
import { EllipsisOutlined } from '@ant-design/icons';

export function formatFileSize(value?: number) {
  const size = Number(value || 0);
  if (size < 1024) return `${size} Б`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} КБ`;
  if (size < 1024 * 1024 * 1024) return `${(size / 1024 / 1024).toFixed(1)} МБ`;
  return `${(size / 1024 / 1024 / 1024).toFixed(1)} ГБ`;
}

export function FileIcon({ title, className }: { title: string; className?: string }) {
  const extension = title.match(/\.([^./]+)$/)?.[1].toUpperCase() ?? '';
  const label = extension.startsWith('XLS') ? 'XLS' : extension.startsWith('DOC') ? 'DOC' : extension.slice(0, 4);
  const color =
    label === 'PDF'
      ? '#df4848'
      : ['XLS', 'CSV', 'ODS'].includes(label)
        ? '#17895b'
        : ['DOC', 'RTF', 'ODT'].includes(label)
          ? '#3172d8'
          : ['JPG', 'JPEG', 'PNG', 'WEBP', 'GIF'].includes(label)
            ? '#905dc7'
            : '#64748b';
  return (
    <svg
      aria-hidden="true"
      width={24}
      height={28}
      className={className}
      style={{ color, flexShrink: 0 }}
      viewBox="0 0 30 36"
    >
      <path
        d="M5 2h13l9 9v20q0 3-3 3H6q-3 0-3-3V5q0-3 2-3Z"
        fill="currentColor"
        fillOpacity=".09"
        stroke="currentColor"
        strokeOpacity=".62"
        strokeWidth="1.2"
      />
      <path d="M18 2v7q0 2 2 2h7" fill="currentColor" fillOpacity=".25" stroke="currentColor" strokeWidth="1.1" />
      <rect y="16" width="26" height="13" rx="2.5" fill="currentColor" />
      <text
        x="13"
        y="25.3"
        textAnchor="middle"
        fill="#fff"
        fontFamily="Arial,sans-serif"
        fontWeight="700"
        fontSize={label.length > 3 ? 7 : 8.5}
      >
        {label || '•••'}
      </text>
    </svg>
  );
}

export function FileContextMenu({ items, children }: { items: MenuProps['items']; children: React.ReactElement }) {
  return items?.length ? (
    <Dropdown overlayStyle={actionMenuStyle} trigger={['contextMenu']} menu={{ items }}>
      {children}
    </Dropdown>
  ) : (
    children
  );
}

export function FileActionsButton({ menu, label }: { menu: MenuProps; label: string }) {
  return (
    <Dropdown overlayStyle={actionMenuStyle} menu={menu} trigger={['click']}>
      <Button size="small" type="text" aria-label={label} aria-haspopup="menu" icon={<EllipsisOutlined />} />
    </Dropdown>
  );
}

type FileItemProps = {
  title: string;
  onOpen?: () => void;
  size?: number;
  children?: React.ReactNode;
  className?: string;
  iconClassName?: string;
  titleClassName?: string;
};

export function FileItem({ title, onOpen, size, children, className, iconClassName, titleClassName }: FileItemProps) {
  const { token } = theme.useToken();
  const name = (
    <span
      className={titleClassName}
      title={title}
      style={
        titleClassName ? undefined : { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }
      }
    >
      {title}
    </span>
  );
  const content = (
    <>
      <FileIcon title={title} className={iconClassName} />
      {size == null ? (
        name
      ) : (
        <span style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
          {name}
          <span style={{ fontSize: token.fontSizeSM, color: token.colorTextSecondary }}>{formatFileSize(size)}</span>
        </span>
      )}
      {children}
    </>
  );
  const style: React.CSSProperties | undefined = className
    ? undefined
    : {
        display: 'flex',
        flex: '1 1 auto',
        alignItems: 'center',
        gap: token.marginXS,
        minWidth: 0,
        padding: token.paddingXXS,
        border: 0,
        background: 'transparent',
        font: 'inherit',
        textAlign: 'start',
        color: onOpen ? token.colorLink : token.colorText,
        cursor: onOpen ? 'pointer' : undefined,
      };
  return onOpen ? (
    <button className={className} style={style} type="button" aria-label={title} onClick={onOpen}>
      {content}
    </button>
  ) : (
    <span className={className} style={style}>
      {content}
    </span>
  );
}

export function FileAttachment({
  items,
  selection,
  ...file
}: FileItemProps & {
  items?: MenuProps['items'];
  selection?: React.ReactNode;
}) {
  return (
    <FileContextMenu items={items}>
      <Flex
        align="center"
        gap="small"
        style={{ minWidth: 0, maxWidth: '100%' }}
        onContextMenu={items?.length ? (event) => event.stopPropagation() : undefined}
      >
        {selection}
        <FileItem {...file} />
        {!!items?.length && <FileActionsButton label={'Действия с файлом ' + file.title} menu={{ items }} />}
      </Flex>
    </FileContextMenu>
  );
}
