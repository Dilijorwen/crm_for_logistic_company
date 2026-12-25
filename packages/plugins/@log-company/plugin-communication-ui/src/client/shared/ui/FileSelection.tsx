/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React, { forwardRef } from 'react';
import { Button, Flex, Progress, theme, type ButtonProps } from 'antd';
import { CloseOutlined, PaperClipOutlined } from '@ant-design/icons';
import { FileItem } from './FileItem';

export const AttachButton = forwardRef<HTMLButtonElement, ButtonProps>(function AttachButton(props, ref) {
  return <Button ref={ref} aria-label="Прикрепить файл" icon={<PaperClipOutlined />} {...props} />;
});

export const FileInput = forwardRef<
  HTMLInputElement,
  {
    accept?: string;
    directory?: boolean;
    onSelect(files: File[]): void;
  }
>(function FileInput({ accept, directory, onSelect }, ref) {
  return (
    <input
      type="file"
      ref={ref}
      hidden
      multiple
      accept={accept}
      {...(directory ? { webkitdirectory: '' } : {})}
      onChange={(event) => {
        const files = Array.from(event.currentTarget.files ?? []);
        event.currentTarget.value = '';
        if (files.length) onSelect(files);
      }}
    />
  );
});

interface PendingFileProps {
  name: string;
  size?: number;
  uploading?: boolean;
  percent?: number;
  failed?: boolean;
  removing?: boolean;
  disabled?: boolean;
  onRemove(): void;
}

export function PendingFile({
  name,
  size,
  uploading,
  percent,
  failed,
  disabled,
  removing,
  onRemove,
}: PendingFileProps) {
  const { token } = theme.useToken();
  return (
    <Flex
      vertical
      style={{
        minWidth: 0,
        maxWidth: 'min(100%, 320px)',
        paddingInline: token.paddingXXS,
        background: failed ? token.colorErrorBg : token.colorFillQuaternary,
        borderRadius: token.borderRadius,
      }}
    >
      <Flex align="center" gap="small">
        <FileItem title={name} size={size} />
        <Button
          type="text"
          size="small"
          aria-label={'Убрать файл ' + name}
          icon={<CloseOutlined />}
          loading={removing}
          disabled={disabled || uploading}
          onClick={onRemove}
        />
      </Flex>
      {uploading && (
        <Progress aria-label={'Загрузка ' + name} size="small" status="active" percent={Math.round(percent ?? 0)} />
      )}
      {failed && (
        <span role="alert" style={{ color: token.colorError }}>
          Не удалось загрузить файл. Уберите его и выберите снова.
        </span>
      )}
    </Flex>
  );
}
