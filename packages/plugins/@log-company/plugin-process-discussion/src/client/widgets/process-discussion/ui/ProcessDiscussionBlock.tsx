/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { DeleteOutlined, CloseOutlined, LoadingOutlined, PaperClipOutlined, SendOutlined } from '@ant-design/icons';
import { css, useACLRoleContext, useCurrentUserContext } from '@nocobase/client';
import {
  useShipmentTarget as useProcessTarget,
  type ProcessModelContext as ProcessDiscussionModelContext,
} from '@log-company/plugin-process-governance/client';
import { observer } from '@formily/react';
import {
  Alert,
  Popconfirm,
  Avatar,
  Button,
  Divider,
  Empty,
  Input,
  Space,
  Spin,
  Tooltip,
  Upload,
  theme as antdTheme,
} from 'antd';
import dayjs from 'dayjs';
import React, { useMemo } from 'react';
import type { WorkspaceDiscussionMessage as DiscussionMessage } from '../../../entities/discussion';
import {
  ATTACHMENT_FIELD,
  useDiscussionThread,
  type AttachmentRecord,
  type ProcessResourceKey,
} from '../model/useDiscussionThread';

type ProcessDiscussionBlockProps = {
  processId?: ProcessResourceKey | null;
  modelContext?: ProcessDiscussionModelContext;
  workspace?: { entity: 'run' | 'shipment'; id: ProcessResourceKey };
};

const blockClass = css`
  display: flex;
  flex-direction: column;
  min-height: 360px;
  max-height: 680px;
  min-width: 0;

  .process-discussion-list {
    flex: 1 1 auto;
    min-height: 220px;
    overflow: auto;
    padding: 0 4px 12px;
  }

  .process-discussion-load {
    display: flex;
    justify-content: center;
    padding: 2px 0 12px;
  }

  .process-discussion-date {
    margin: 12px 0;
  }

  .process-discussion-item {
    display: grid;
    grid-template-columns: 32px minmax(0, 1fr);
    gap: 10px;
    padding: 10px 12px;
    border: 1px solid var(--process-discussion-border);
    border-radius: 6px;
    background: var(--process-discussion-bg);
  }

  .process-discussion-item + .process-discussion-item {
    margin-top: 8px;
  }

  .process-discussion-item-own {
    border-color: var(--process-discussion-own-border);
    background: var(--process-discussion-own-bg);
  }

  .process-discussion-meta {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 12px;
    margin-bottom: 4px;
  }

  .process-discussion-author {
    min-width: 0;
    font-weight: 500;
    color: var(--process-discussion-text);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .process-discussion-time {
    flex: 0 0 auto;
    font-size: 12px;
    color: var(--process-discussion-text-tertiary);
  }

  .process-discussion-text {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    color: var(--process-discussion-text);
    line-height: 1.55;
  }

  .process-discussion-files {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-top: 8px;
  }

  .process-discussion-file {
    max-width: min(260px, 100%);
  }

  .process-discussion-file span:last-child {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .process-discussion-composer {
    container-type: inline-size;
    flex: 0 0 auto;
    border-top: 1px solid var(--process-discussion-border-secondary);
    padding-top: 12px;
  }

  .process-discussion-composer-row {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    gap: 8px;
    align-items: end;
  }

  @container (max-width: 520px) {
    .process-discussion-composer-row {
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
    }

    .process-discussion-composer-row textarea {
      order: -1;
      flex: 0 0 100%;
    }
  }

  @container (max-width: 310px) {
    .process-discussion-attach-label {
      display: none;
    }
  }

  .process-discussion-upload {
    display: flex;
    flex-wrap: wrap;
    max-width: 100%;
    gap: 6px;
    margin-top: 8px;
  }

  .process-discussion-upload-item {
    display: inline-flex;
    align-items: center;
    max-width: min(360px, 100%);
  }

  .process-discussion-upload-item > button:first-child {
    min-width: 0;
  }

  .process-discussion-upload-name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
`;

function normalizeAttachmentUrl(file: AttachmentRecord) {
  if (!file?.url) {
    return '';
  }
  if (file.url.startsWith('http://') || file.url.startsWith('https://')) {
    return file.url;
  }
  return `${window.location.origin}/${file.url.replace(/^\//, '')}`;
}

function getAttachmentTitle(file: AttachmentRecord, fallback: string) {
  return file?.title || file?.filename || fallback;
}

function getAuthorName(messageItem: DiscussionMessage, fallback: string) {
  const user = messageItem.createdBy;
  return user?.nickname || user?.username || fallback;
}

function getInitials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join('');
}

function getDateLabel(value: string | undefined, todayLabel: string, yesterdayLabel: string) {
  const date = dayjs(value);
  const today = dayjs();
  if (date.isSame(today, 'day')) {
    return todayLabel;
  }
  if (date.isSame(today.subtract(1, 'day'), 'day')) {
    return yesterdayLabel;
  }
  return date.format('DD.MM.YYYY');
}

function getRenderableText(value: unknown): string | undefined {
  if (typeof value !== 'string') {
    return value == null ? undefined : String(value).trim() || undefined;
  }
  return value.trim() || undefined;
}

function ProcessDiscussionBlockComponent({ processId, modelContext, workspace }: ProcessDiscussionBlockProps) {
  const processTarget = useProcessTarget(modelContext, processId);
  const key = workspace?.id ?? (processTarget.status === 'ready' ? processTarget.key : undefined);
  return (
    <DiscussionThread
      key={JSON.stringify([workspace?.entity, key])}
      workspace={workspace}
      processTarget={processTarget}
    />
  );
}

function DiscussionThread({
  workspace,
  processTarget,
}: Pick<ProcessDiscussionBlockProps, 'workspace'> & { processTarget: ReturnType<typeof useProcessTarget> }) {
  const { token } = antdTheme.useToken();
  const { allowAll } = useACLRoleContext();
  const currentUser = useCurrentUserContext()?.data?.data;
  const workspaceEntity = workspace?.entity;
  const processKey = workspace?.id ?? processTarget.key;
  const {
    containerRef,
    listRef,
    items,
    hasMore,
    loading,
    loadingPrevious,
    error,
    loadPrevious,
    deleteComment,
    text,
    changeText,
    submitting,
    canSubmit,
    submit,
    fileList,
    setFileList,
    uploadRequest,
    removeFile,
    removingFileUid,
  } = useDiscussionThread(processKey, workspaceEntity);
  const themeStyle = useMemo(
    () =>
      ({
        '--process-discussion-border': token.colorBorder,
        '--process-discussion-border-secondary': token.colorBorderSecondary,
        '--process-discussion-bg': token.colorBgContainer,
        '--process-discussion-own-bg': token.colorFillTertiary,
        '--process-discussion-own-border': token.colorPrimaryBorder,
        '--process-discussion-text': token.colorText,
        '--process-discussion-text-tertiary': token.colorTextTertiary,
      }) as React.CSSProperties,
    [token],
  );

  const groupedItems = useMemo(() => {
    const groups: { label: string; items: DiscussionMessage[] }[] = [];
    items.forEach((item) => {
      const label = getDateLabel(item.createdAt, 'Сегодня', 'Вчера');
      let group = groups[groups.length - 1];
      if (!group || group.label !== label) {
        group = { label, items: [] };
        groups.push(group);
      }
      group.items.push(item);
    });
    return groups;
  }, [items]);

  if (!workspaceEntity && processTarget.status === 'loading') {
    return (
      <div style={{ display: 'flex', justifyContent: 'center', padding: 32 }}>
        <Spin indicator={<LoadingOutlined spin />} />
      </div>
    );
  }

  if (!workspaceEntity && processTarget.status !== 'ready') {
    return <Alert type="info" showIcon message="Сначала сохраните поставку, чтобы открыть обсуждение." />;
  }

  return (
    <div ref={containerRef} className={blockClass} style={themeStyle}>
      {error ? <Alert type="warning" showIcon message={error} style={{ marginBottom: 12 }} /> : null}
      <div ref={listRef} className="process-discussion-list">
        {hasMore ? (
          <div className="process-discussion-load">
            <Button size="small" loading={loadingPrevious} onClick={loadPrevious}>
              Загрузить предыдущие
            </Button>
          </div>
        ) : null}
        {loading && items.length === 0 ? (
          <div style={{ display: 'flex', justifyContent: 'center', padding: 32 }}>
            <Spin indicator={<LoadingOutlined spin />} />
          </div>
        ) : null}
        {!loading && items.length === 0 ? (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Сообщений пока нет" />
        ) : null}
        {groupedItems.map((group) => (
          <React.Fragment key={group.label}>
            <Divider plain className="process-discussion-date">
              {group.label}
            </Divider>
            {group.items.map((item) => {
              const authorName = getAuthorName(item, 'Пользователь');
              const isOwn = currentUser?.id != null && String(currentUser.id) === String(item.createdBy?.id);
              const attachments = Array.isArray(item[ATTACHMENT_FIELD]) ? item[ATTACHMENT_FIELD] : [];
              const textContent = getRenderableText(item.text);
              return (
                <div
                  key={item.messageKey ?? String(item.id)}
                  className={`process-discussion-item ${isOwn ? 'process-discussion-item-own' : ''}`}
                >
                  <Avatar size={32}>{getInitials(authorName) || '?'}</Avatar>
                  <div style={{ minWidth: 0 }}>
                    <div className="process-discussion-meta">
                      <span className="process-discussion-author" title={authorName}>
                        {authorName}
                        {item.source && ` · ${item.source}`}
                      </span>
                      <Tooltip title={dayjs(item.createdAt).format('DD.MM.YYYY HH:mm:ss')}>
                        <span className="process-discussion-time">{dayjs(item.createdAt).format('HH:mm')}</span>
                      </Tooltip>
                      {(item.canDestroy ?? allowAll) && (
                        <Popconfirm
                          title="Удалить комментарий?"
                          description="Он исчезнет из общего обсуждения."
                          okText="Удалить"
                          okButtonProps={{ danger: true }}
                          cancelText="Отмена"
                          onConfirm={() => deleteComment(item)}
                        >
                          <Button
                            type="text"
                            danger
                            size="small"
                            icon={<DeleteOutlined />}
                            aria-label="Удалить комментарий"
                          />
                        </Popconfirm>
                      )}
                    </div>
                    {textContent ? <div className="process-discussion-text">{textContent}</div> : null}
                    {attachments.length ? (
                      <div className="process-discussion-files">
                        {attachments.map((file) => {
                          const url = normalizeAttachmentUrl(file);
                          const title = getAttachmentTitle(file, `Файл ${file?.id || ''}`.trim());
                          return (
                            <Button
                              key={String(file.id)}
                              className="process-discussion-file"
                              size="small"
                              href={url}
                              target="_blank"
                              rel="noopener noreferrer"
                              icon={<PaperClipOutlined />}
                            >
                              {title}
                            </Button>
                          );
                        })}
                      </div>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </React.Fragment>
        ))}
      </div>
      <div className="process-discussion-composer">
        <div className="process-discussion-composer-row">
          <Upload
            multiple
            fileList={fileList}
            customRequest={uploadRequest}
            showUploadList={false}
            onChange={({ fileList: nextFileList }) => setFileList(nextFileList)}
          >
            <Button aria-label="Прикрепить файл" icon={<PaperClipOutlined />}>
              <span className="process-discussion-attach-label">Прикрепить файл</span>
            </Button>
          </Upload>
          <Input.TextArea
            autoSize={{ minRows: 1, maxRows: 5 }}
            value={text}
            aria-label="Сообщение"
            placeholder="Написать сообщение..."
            onChange={(event) => changeText(event.target.value)}
            onPressEnter={(event) => {
              if (!event.shiftKey) {
                event.preventDefault();
                submit();
              }
            }}
          />
          <Button type="primary" icon={<SendOutlined />} disabled={!canSubmit} loading={submitting} onClick={submit}>
            Отправить
          </Button>
        </div>
        {fileList.length ? (
          <div className="process-discussion-upload">
            {fileList.map((file) => (
              <Tooltip key={file.uid} title={file.name}>
                <Space.Compact className="process-discussion-upload-item">
                  <Button
                    size="small"
                    icon={file.status === 'uploading' ? <LoadingOutlined /> : <PaperClipOutlined />}
                    danger={file.status === 'error'}
                  >
                    <span className="process-discussion-upload-name">{file.name}</span>
                  </Button>
                  <Button
                    size="small"
                    icon={removingFileUid === file.uid ? <LoadingOutlined /> : <CloseOutlined />}
                    aria-label={`Убрать файл ${file.name}`}
                    disabled={submitting || file.status === 'uploading' || removingFileUid !== null}
                    onClick={() => removeFile(file)}
                  />
                </Space.Compact>
              </Tooltip>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
}

export const ProcessDiscussionBlock = observer(ProcessDiscussionBlockComponent, {
  displayName: 'ProcessDiscussionBlock',
});
