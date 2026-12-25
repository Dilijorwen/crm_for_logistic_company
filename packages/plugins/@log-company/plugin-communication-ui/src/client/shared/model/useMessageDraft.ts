/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { useCallback, useRef, useState } from 'react';

interface Draft<T, Metadata> {
  text: string;
  metadata?: Metadata;
  revision: number;
  files: T[];
  replyId?: string;
  sending: boolean;
}

function emptyDraft<T, Metadata>(): Draft<T, Metadata> {
  return { text: '', revision: 0, files: [], sending: false };
}

// The owner stays mounted when the active conversation changes. Every callback captures its original key.
export function useMessageDraft<T, Metadata = undefined>(key: string) {
  const [drafts, setDrafts] = useState(() => new Map<string, Draft<T, Metadata>>());
  const pending = useRef(new Set<string>());
  const draft = drafts.get(key) ?? emptyDraft<T, Metadata>();

  const update = useCallback(
    (change: (current: Draft<T, Metadata>) => Draft<T, Metadata>) => {
      setDrafts((previous) => {
        const current = previous.get(key) ?? emptyDraft<T, Metadata>();
        const next = change(current);
        const result = new Map(previous);
        if (next.text || next.files.length || next.sending || next.replyId) result.set(key, next);
        else result.delete(key);
        return result;
      });
    },
    [key],
  );

  const setFiles = useCallback(
    (change: (files: T[]) => T[]) => {
      update((current) => ({ ...current, files: change(current.files) }));
    },
    [update],
  );

  async function send(action: () => Promise<void>, retryMetadata?: Metadata) {
    if (pending.current.has(key) || draft.sending) return;
    pending.current.add(key);
    update((current) => ({ ...current, sending: true }));
    try {
      await action();
      const submitted = new Set(draft.files);
      update((current) => ({
        ...current,
        text: current.revision === draft.revision ? '' : current.text,
        metadata: current.revision === draft.revision ? undefined : current.metadata,
        files: current.files.filter((file) => !submitted.has(file)),
        replyId: current.replyId === draft.replyId ? undefined : current.replyId,
        sending: false,
      }));
    } catch (error) {
      update((current) => ({
        ...current,
        metadata: current.revision === draft.revision && retryMetadata !== undefined ? retryMetadata : current.metadata,
        sending: false,
      }));
      throw error;
    } finally {
      pending.current.delete(key);
    }
  }

  return {
    ...draft,
    changeText: (text: string, metadata?: Metadata) =>
      update((current) => ({ ...current, text, metadata, revision: current.revision + 1 })),
    setFiles,
    setReply: (replyId?: string) => update((current) => ({ ...current, replyId })),
    clear: () => update(emptyDraft<T, Metadata>),
    send,
  };
}

export type MessageDraft<T, Metadata = undefined> = ReturnType<typeof useMessageDraft<T, Metadata>>;
