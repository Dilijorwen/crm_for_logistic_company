/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { DownOutlined, FolderOutlined, FolderAddOutlined, UploadOutlined } from '@ant-design/icons';
import { Button, Card, Dropdown, Input, Modal, Typography, message } from 'antd';
import React, { useRef, useState } from 'react';
import { readDroppedDocuments } from '../model/droppedDocuments';
import { DocumentTreeContext } from './DocumentTreeRow';
import { blockClass, useDocumentsTheme } from './styles';
import type { UploadPicker } from './DocumentUploadPicker';
import { uploadMenu } from './DocumentActionsButton';
import type { DocumentUploadTarget } from '../model/uploadSelection';

export const DocumentListHeading = React.createContext<React.ReactNode>(null);

export function DocumentBrowser({
  title,
  variant,
  children,
}: {
  title?: string;
  variant?: 'section' | 'card';
  children: React.ReactNode;
}) {
  const nested = React.useContext(DocumentTreeContext);
  const themeStyle = useDocumentsTheme();
  if (nested) return <>{children}</>;
  const heading = title && (
    <Typography.Title level={5} style={{ margin: 0 }} className={variant && 'process-documents-heading'}>
      {variant && <FolderOutlined aria-hidden="true" />}
      {title}
    </Typography.Title>
  );
  const browser = (
    <div className={`${blockClass} process-documents-scroll`} style={themeStyle}>
      <div className="process-documents-shell">
        <DocumentListHeading.Provider value={variant !== 'card' && heading}>{children}</DocumentListHeading.Provider>
      </div>
    </div>
  );
  return variant === 'card' ? (
    <Card size="small" title={heading} className={blockClass} style={themeStyle}>
      {browser}
    </Card>
  ) : (
    browser
  );
}

const directoryInput = { webkitdirectory: '' };

export function CatalogUploadButton({
  busy,
  target,
  picker,
}: {
  busy: boolean;
  target: DocumentUploadTarget;
  picker: React.RefObject<UploadPicker>;
}) {
  return (
    <>
      <Dropdown disabled={busy} menu={{ items: uploadMenu(picker, target, true) }} trigger={['click']}>
        <Button icon={<UploadOutlined aria-hidden="true" />} loading={busy} aria-haspopup="menu">
          Загрузить <DownOutlined aria-hidden="true" />
        </Button>
      </Dropdown>
      {target.createFolder && (
        <Button
          className="company-add-folder"
          icon={<FolderAddOutlined aria-hidden="true" />}
          aria-label="Новая папка"
          title="Новая папка"
          disabled={busy}
          onClick={target.createFolder}
        >
          Новая папка
        </Button>
      )}
    </>
  );
}

export function DocumentUploadButton({
  busy,
  disabled,
  destination,
  upload,
  createFolder,
}: {
  busy: boolean;
  disabled?: boolean;
  destination?: string;
  upload: DocumentUploadTarget['upload'];
  createFolder?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const themeStyle = useDocumentsTheme();
  const unavailable = disabled || busy;

  function close() {
    setOpen(false);
    setDragging(false);
  }

  function submit(selection: () => ReturnType<typeof readDroppedDocuments>) {
    if (unavailable) return;
    close();
    return upload(selection);
  }

  function choose(event: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.currentTarget.files ?? [], (file) => ({
      file,
      name: file.webkitRelativePath || file.name,
    }));
    event.currentTarget.value = '';
    if (files.length) return submit(async () => ({ files, emptyFolders: [] }));
  }

  return (
    <>
      <Button
        icon={<UploadOutlined aria-hidden="true" />}
        loading={busy}
        disabled={disabled}
        onClick={() => setOpen(true)}
      >
        Загрузить
      </Button>
      <Modal open={open && !disabled} title="Загрузка документов" footer={null} width={480} onCancel={close}>
        <div
          className={blockClass}
          style={themeStyle}
          onDragOver={(event) => {
            if (event.dataTransfer.types.includes('Files')) event.preventDefault();
          }}
          onDrop={(event) => {
            event.preventDefault();
            event.stopPropagation();
          }}
        >
          {destination && (
            <div className="process-documents-upload-destination">
              <FolderOutlined aria-hidden="true" />
              <span>
                В папку <Typography.Text strong>{destination}</Typography.Text>
              </span>
            </div>
          )}
          <div
            className={`process-documents-upload-zone${dragging ? ' is-dragging' : ''}`}
            role="region"
            aria-label="Зона загрузки"
            onDragOver={(event) => {
              if (!event.dataTransfer.types.includes('Files')) return;
              event.preventDefault();
              event.stopPropagation();
              event.dataTransfer.dropEffect = unavailable ? 'none' : 'copy';
              setDragging(!unavailable);
            }}
            onDragLeave={(event) => {
              if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) {
                setDragging(false);
              }
            }}
            onDrop={(event) => {
              event.preventDefault();
              event.stopPropagation();
              setDragging(false);
              if (!event.dataTransfer.types.includes('Files') && !event.dataTransfer.files.length) return;
              const transfer = event.dataTransfer;
              return submit(() => readDroppedDocuments(transfer));
            }}
          >
            <UploadOutlined className="process-documents-upload-icon" aria-hidden="true" />
            <Typography.Text strong>Перетащите сюда файлы или папки</Typography.Text>
            <Typography.Text type="secondary">Вложенность папок сохранится</Typography.Text>
          </div>
          <div className="process-documents-upload-choices">
            <Button type="link" disabled={unavailable} onClick={() => fileInput.current?.click()}>
              Выбрать файлы
            </Button>
            <span aria-hidden="true">·</span>
            <Button type="link" disabled={unavailable} onClick={() => folderInput.current?.click()}>
              Выбрать папку
            </Button>
          </div>
          <input type="file" ref={fileInput} hidden multiple onChange={choose} />
          <input type="file" ref={folderInput} {...directoryInput} hidden multiple onChange={choose} />
        </div>
      </Modal>
      {createFolder && (
        <Button disabled={busy || disabled} onClick={createFolder}>
          Новая папка
        </Button>
      )}
    </>
  );
}

export function openDocumentFolderDialog(
  modal: ReturnType<typeof Modal.useModal>[0],
  create: (name: string) => Promise<void>,
) {
  let name = '';
  modal.confirm({
    title: 'Новая папка',
    content: (
      <Input
        aria-label="Название папки"
        autoFocus
        maxLength={200}
        onChange={(event) => {
          name = event.target.value;
        }}
      />
    ),
    okText: 'Создать',
    cancelText: 'Отмена',
    onOk: async () => {
      if (!name.trim() || /[/\\]/.test(name) || ['.', '..'].includes(name.trim())) {
        message.warning('Укажите допустимое название папки.');
        throw new Error('Недопустимое название папки');
      }
      await create(name.trim());
    },
  });
}

export function openDocumentRenameDialog(
  modal: ReturnType<typeof Modal.useModal>[0],
  kind: 'file' | 'folder',
  title: string,
  originalName: string | undefined,
  save: (name: string) => Promise<void>,
) {
  const dot = originalName?.lastIndexOf('.') ?? -1;
  const suffix = dot > 0 ? originalName?.slice(dot) ?? '' : '';
  let name = suffix && title.endsWith(suffix) ? title.slice(0, -suffix.length) : title;
  modal.confirm({
    title: kind === 'file' ? 'Переименовать файл' : 'Переименовать папку',
    content: (
      <Input
        aria-label="Новое имя"
        defaultValue={name}
        addonAfter={suffix || undefined}
        autoFocus
        maxLength={200 - suffix.length}
        onChange={(event) => {
          name = event.target.value;
        }}
      />
    ),
    okText: 'Сохранить',
    cancelText: 'Отмена',
    onOk: () => save(name),
  });
}
