/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { MessageDraft } from '@log-company/plugin-communication-ui/client';
import { useAPIClient, useApp, useCurrentUserContext } from '@nocobase/client';
import { App, Empty, Grid, Input, Modal, Result, Spin, theme } from 'antd';
import React, { useState } from 'react';
import { CHAT_LIMITS } from '../../../../shared/chatLimits';
import { useChatTranslation } from '../../../shared/lib';
import {
  deleteChat,
  dispatchChatRefresh,
  errorMessage,
  updateGroupChat,
  useChatDetails,
  useChatMessages,
  type ChatListItem,
} from '../../../entities/chat';
import { ChatHeader } from './ChatHeader';
import { ManageMembersModal } from '../../../features/manage-chat-members';
import { MessageComposer } from './MessageComposer';
import { MessageList } from './MessageList';
import { ForwardMessageModal } from './ForwardMessageModal';
import { ChatFilesModal } from './ChatFilesModal';
import { SelectionBar } from './SelectionBar';
import { useChatSelection } from '../model/useChatSelection';

interface ChatViewProps {
  draft: MessageDraft<File>;
  chatId: string | null;
  showBack: boolean;
  onBack: () => void;
  onLeft: () => void;
  chats: ChatListItem[];
  onForwarded: (id: string) => void;
}

export function ChatView({ draft, chatId, showBack, onBack, onLeft, chats, onForwarded }: ChatViewProps) {
  const { t } = useChatTranslation();
  const screens = Grid.useBreakpoint();
  const app = useApp();
  const { message } = App.useApp();
  const { token } = theme.useToken();
  const api = useAPIClient();
  const currentUser = useCurrentUserContext();
  const currentUserId = String(currentUser?.data?.data?.id || '');
  const { details, loading: detailsLoading, error: detailsError, refresh: refreshDetails } = useChatDetails(chatId);
  const { messages, loading, loadingOlder, hasOlder, error, loadOlder, send, remove } = useChatMessages(chatId);
  const [manageOpen, setManageOpen] = useState(false);
  const [editTitleOpen, setEditTitleOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [savingTitle, setSavingTitle] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [filesOpen, setFilesOpen] = useState(false);
  const selection = useChatSelection(messages);
  const reply = messages.find((item) => item.chatId === chatId && item.id === draft.replyId && !item.deletedAt);

  if (!chatId) {
    return <Empty description={t('chat.select')} style={{ margin: 'auto' }} />;
  }
  if (detailsLoading && !details) {
    return <Spin aria-label={t('common.loading')} style={{ margin: 'auto' }} />;
  }
  if (detailsError || !details) {
    return <Result status="error" title={t('errors.loadChat')} />;
  }

  const saveTitle = async () => {
    if (!title.trim()) return;
    setSavingTitle(true);
    try {
      await updateGroupChat(api, details.id, title);
      await refreshDetails();
      dispatchChatRefresh();
      setEditTitleOpen(false);
    } catch (requestError) {
      message.error(errorMessage(requestError, t('errors.updateFailed')));
    } finally {
      setSavingTitle(false);
    }
  };

  const removeChat = async (): Promise<void> => {
    if (deleting) return;
    setDeleting(true);
    try {
      await deleteChat(api, details.id);
      onLeft();
      message.success('Чат удалён');
    } catch (requestError) {
      message.error(errorMessage(requestError, 'Не удалось удалить чат'));
    } finally {
      setDeleting(false);
    }
  };

  const gutter = showBack ? 10 : token.padding;
  // The desktop AI launcher floats over the bottom-right corner, including on hover.
  const hasLauncher = !showBack && Boolean(app.pm.get('@nocobase/plugin-ai'));
  const insets = {
    '--chat-gutter': `${gutter}px`,
    '--chat-composer-end': `${hasLauncher ? 80 : gutter}px`,
    '--chat-history-bottom': `${hasLauncher ? 32 : gutter}px`,
  };

  return (
    <div
      data-testid="chat-view"
      style={{
        ...insets,
        display: 'flex',
        flex: 1,
        flexDirection: 'column',
        width: '100%',
        height: '100%',
        minWidth: 0,
        minHeight: 0,
        overflow: 'hidden',
      }}
    >
      <ChatHeader
        chat={details}
        onFiles={() => setFilesOpen(true)}
        showBack={showBack}
        onBack={onBack}
        onDelete={removeChat}
        deleting={deleting}
        onManageMembers={() => setManageOpen(true)}
        onEditTitle={() => {
          setTitle(details.title);
          setEditTitleOpen(true);
        }}
      />
      {error ? <Result status="error" title={t('errors.loadMessages')} /> : null}
      <MessageList
        isGroup={details.type === 'group'}
        onReply={details.unavailable ? undefined : draft.setReply}
        selection={selection}
        messages={messages}
        currentUserId={currentUserId}
        loading={loading}
        loadingOlder={loadingOlder}
        hasOlder={hasOlder}
        onLoadOlder={loadOlder}
        onDelete={remove}
      />
      {selection.count ? (
        <div
          style={{
            padding: 'var(--chat-gutter)',
            paddingInlineEnd: 'var(--chat-composer-end)',
            borderTop: '1px solid ' + token.colorBorderSecondary,
          }}
        >
          <SelectionBar selection={selection} />
        </div>
      ) : null}
      <div hidden={Boolean(selection.count)}>
        <MessageComposer
          disabled={details.unavailable}
          onSend={send}
          narrow={!screens.lg}
          currentUserId={currentUserId}
          reply={reply}
          draft={draft}
        />
      </div>
      {selection.forward.length ? (
        <ForwardMessageModal
          currentUserId={currentUserId}
          chats={chats}
          source={selection.forward}
          onSentToProcess={selection.clear}
          onClose={selection.closeForward}
          onForwarded={onForwarded}
        />
      ) : null}
      {filesOpen ? (
        <ChatFilesModal
          chatId={details.id}
          history={messages}
          chats={chats}
          currentUserId={currentUserId}
          onForwarded={onForwarded}
          onClose={() => setFilesOpen(false)}
        />
      ) : null}
      <ManageMembersModal
        open={manageOpen}
        chat={details}
        currentUserId={currentUserId}
        onClose={() => setManageOpen(false)}
        onChanged={async () => {
          await refreshDetails();
          dispatchChatRefresh();
        }}
        onLeft={onLeft}
      />
      <Modal
        open={editTitleOpen}
        title={t('chat.editTitle')}
        okText={t('common.save')}
        cancelText={t('common.cancel')}
        confirmLoading={savingTitle}
        onOk={saveTitle}
        onCancel={() => setEditTitleOpen(false)}
      >
        <Input
          value={title}
          maxLength={CHAT_LIMITS.maximumGroupTitleLength}
          onChange={(event) => setTitle(event.target.value)}
          aria-label={t('chat.title')}
          style={{ marginTop: token.marginXS }}
        />
      </Modal>
    </div>
  );
}
