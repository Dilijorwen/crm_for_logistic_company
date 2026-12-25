/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { CheckSquareOutlined, DeleteOutlined, ShareAltOutlined } from '@ant-design/icons';
import { useApp, useACLRoleContext, useCurrentUserContext } from '@nocobase/client';
import {
  useShipmentTarget as useProcessTarget,
  type ProcessModelContext as ProcessDiscussionModelContext,
} from '@log-company/plugin-process-governance/client';
import {
  ConversationComposer,
  MessageBubble,
  MessageFeed,
  MessageSelectionBar,
  PendingFile,
  useMessageDraft,
  type MessageDraft,
} from '@log-company/plugin-communication-ui/client';
import { observer } from '@formily/react';
import { Alert, Checkbox, Flex, Modal, Spin, type MenuProps } from 'antd';
import React, { useState } from 'react';
import type { WorkspaceDiscussionMessage as DiscussionMessage } from '../../../entities/discussion';
import { discussionMessageKey } from '../model/useDiscussionMessages';
import { useDiscussionThread, type ProcessResourceKey, type PendingAttachment } from '../model/useDiscussionThread';
import { DiscussionAttachment, prepareDiscussionAttachment } from './DiscussionAttachment';

import { MentionText, useMentionPicker } from './DiscussionMentions';
import type { MentionDraft } from '../model/discussionMentions';

import { useDiscussionSelection, type ForwardSource } from '../model/useDiscussionSelection';
type ForwardSelection = { sources: ForwardSource[]; fileId?: string };

type ProcessDiscussionBlockProps = {
  focusId?: string;
  processId?: ProcessResourceKey | null;
  modelContext?: ProcessDiscussionModelContext;
  workspace?: { entity: 'run' | 'shipment'; id: ProcessResourceKey };
};

function ProcessDiscussionBlockComponent({ processId, modelContext, workspace, focusId }: ProcessDiscussionBlockProps) {
  const processTarget = useProcessTarget(modelContext, processId);
  const processKey = workspace?.id ?? (processTarget.status === 'ready' ? processTarget.key : undefined);
  const userId = useCurrentUserContext()?.data?.data?.id;
  const key = JSON.stringify([userId, workspace?.entity, processKey]);
  const draft = useMessageDraft<PendingAttachment, MentionDraft>(key);
  if (!workspace && processTarget.status === 'loading') {
    return (
      <Flex justify="center" style={{ padding: 32 }}>
        <Spin aria-label="Загрузка обсуждения" />
      </Flex>
    );
  }
  if (processKey == null) {
    return <Alert type="info" showIcon message="Сначала сохраните поставку, чтобы открыть обсуждение." />;
  }
  return (
    <DiscussionThread
      key={key}
      userId={userId}
      processKey={processKey}
      entity={workspace?.entity}
      draft={draft}
      focusId={workspace ? focusId : undefined}
    />
  );
}

function DiscussionThread({
  processKey,
  entity,
  userId,
  draft,
  focusId,
}: {
  focusId?: string;
  processKey: ProcessResourceKey;
  entity?: 'run' | 'shipment';
  userId?: string | number;
  draft: MessageDraft<PendingAttachment, MentionDraft>;
}) {
  const { allowAll } = useACLRoleContext();
  const thread = useDiscussionThread(processKey, entity, draft, focusId);
  const picker = useMentionPicker(thread.workspaceApi, entity === 'run' ? processKey : undefined, draft);
  const focusKey = focusId && entity + ':' + focusId;
  const [modal, modalHolder] = Modal.useModal();
  const [forwardSource, setForwardSource] = useState<ForwardSource>();
  const ForwardDialog = useApp().getComponent<{ source: ForwardSource; onClose(): void }>(
    'DiscussionForwardDialog',
    false,
  );
  const ProcessFileLinks = useApp().getComponent<{
    message: { kind: 'process'; id: string; links: DiscussionMessage['links'] };
    onSelect?(): void;
  }>('ProcessFileLinks', false);
  const [pending, setPending] = useState<ForwardSelection>();
  const LinkDialog = useApp().getComponent<ForwardSelection & { onClose(): void; onSent(): void }>(
    'SendFileLinksDialog',
    false,
  );
  const selection = useDiscussionSelection(thread.items, entity ? undefined : processKey);
  const selecting = !!LinkDialog && selection.selected.length > 0;
  const isOwn = (item: DiscussionMessage) =>
    userId != null && item.createdBy?.id != null && String(userId) === String(item.createdBy.id);

  function renderMessage(item: DiscussionMessage) {
    const authorName = item.createdBy?.nickname || item.createdBy?.username || 'Пользователь';
    const attachments = Array.isArray(item.attachment) ? item.attachment.map(prepareDiscussionAttachment) : [];
    const key = discussionMessageKey(item);
    const source = selection.sources.get(key);
    const toggle = () => selection.toggle(key);
    const onSelect = selecting && source ? toggle : undefined;
    const items: MenuProps['items'] = [];
    if (source && LinkDialog) {
      items.push({
        key: 'forward',
        icon: <ShareAltOutlined />,
        label: 'Переслать',
        onClick: () => setPending({ sources: [source] }),
      });
      if (attachments.length > 1)
        for (const file of attachments) {
          file.items.push({
            key: 'forward',
            icon: <ShareAltOutlined />,
            label: 'Переслать',
            onClick: () => setPending({ sources: [source], fileId: String(file.id) }),
          });
        }
    } else if (source && ForwardDialog && item.text?.trim()) {
      items.push({
        key: 'forward',
        icon: <ShareAltOutlined />,
        label: 'Переслать',
        onClick: () => setForwardSource(source),
      });
    }
    if (attachments.length === 1) items.push(...attachments[0].items);
    if (LinkDialog && source)
      items.push({ key: 'select', icon: <CheckSquareOutlined />, label: 'Выбрать', onClick: toggle });
    if (item.canDestroy ?? allowAll) {
      if (items.length) items.push({ type: 'divider' });
      items.push({
        key: 'delete',
        danger: true,
        icon: <DeleteOutlined />,
        label: 'Удалить',
        onClick: () => {
          modal.confirm({
            title: 'Удалить комментарий?',
            content: 'Он исчезнет из общего обсуждения.',
            okText: 'Удалить',
            cancelText: 'Отмена',
            okButtonProps: { danger: true },
            onOk: () => thread.deleteComment(item),
          });
        },
      });
    }
    return (
      <MessageBubble
        authorName={authorName}
        authorId={item.createdBy?.id == null ? undefined : String(item.createdBy.id)}
        own={isOwn(item)}
        createdAt={item.createdAt}
        forwardedFrom={item.forwardedFrom}
        source={
          item.fromChat && !item.forwardedFrom
            ? [item.source, 'Переслано из чата'].filter(Boolean).join(' · ')
            : item.source
        }
        selected={selecting ? selection.has(key) : key === focusKey}
        onSelect={onSelect}
        actions={
          onSelect && (
            <Checkbox
              aria-label={
                'Выбрать сообщение: ' +
                (item.text?.trim().slice(0, 40) || attachments[0]?.name || item.links?.[0]?.name || 'Файл')
              }
              checked={selection.has(key)}
              onChange={onSelect}
              style={{ padding: 10, flexShrink: 0 }}
            />
          )
        }
        text={
          item.mentions?.length ? (
            <MentionText item={item} api={thread.workspaceApi} refresh={thread.refresh} />
          ) : (
            String(item.text ?? '').trim()
          )
        }
        menu={{ items }}
      >
        {item.links?.length && ProcessFileLinks ? (
          <ProcessFileLinks message={{ kind: 'process', id: String(item.id), links: item.links }} onSelect={onSelect} />
        ) : null}
        {attachments.map((file) => (
          <DiscussionAttachment
            onSelect={onSelect}
            key={String(file.id)}
            file={file}
            fileMenu={attachments.length > 1}
          />
        ))}
      </MessageBubble>
    );
  }

  return (
    <Flex vertical ref={thread.containerRef} style={{ height: 'clamp(360px, 60dvh, 680px)', minWidth: 0 }}>
      {thread.error && <Alert type="warning" showIcon message={thread.error} />}
      {thread.sendError && (
        <Alert type="warning" showIcon closable message={thread.sendError} onClose={thread.dismissSendError} />
      )}
      <MessageFeed
        items={thread.items}
        focusKey={focusKey}
        label="Обсуждение процесса"
        getKey={discussionMessageKey}
        isOwn={isOwn}
        renderMessage={renderMessage}
        loading={thread.loading}
        hasOlder={thread.hasMore}
        loadingOlder={thread.loadingPrevious}
        onLoadOlder={thread.loadPrevious}
      />
      {modalHolder}
      {pending && LinkDialog && (
        <LinkDialog {...pending} onClose={() => setPending(undefined)} onSent={selection.clear} />
      )}
      {ForwardDialog && forwardSource && (
        <ForwardDialog source={forwardSource} onClose={() => setForwardSource(undefined)} />
      )}
      {selecting ? (
        <div style={{ padding: 12 }}>
          {selection.selected.length > 50 && <Alert type="warning" message="Выберите до 50 сообщений." />}
          <MessageSelectionBar
            count={selection.selected.length}
            clear={selection.clear}
            disabled={selection.selected.length > 50}
            forward={() => setPending({ sources: selection.selected })}
          />
        </div>
      ) : (
        <>
          {entity === 'run' && picker.menu}
          <ConversationComposer
            text={draft.text}
            {...(entity === 'run' ? picker.props : { onChange: draft.changeText })}
            onSelect={thread.selectFiles}
            onSend={thread.submit}
            sending={draft.sending}
            canSend={thread.canSubmit}
            attachments={
              draft.files.length > 0 &&
              draft.files.map((entry, index) => (
                <PendingFile
                  key={entry.file.name + '-' + index}
                  name={entry.file.name}
                  size={entry.file.size}
                  uploading={entry.status === 'uploading'}
                  percent={entry.percent}
                  failed={entry.status === 'error'}
                  removing={entry.status === 'removing'}
                  disabled={draft.sending || entry.status === 'removing'}
                  onRemove={() => thread.removeFile(entry)}
                />
              ))
            }
          />
        </>
      )}
    </Flex>
  );
}

export const ProcessDiscussionBlock = observer(ProcessDiscussionBlockComponent, {
  displayName: 'ProcessDiscussionBlock',
});
