/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { useEffect, useState } from 'react';
import type { WorkspaceDiscussionMessage as DiscussionMessage } from '../../../entities/discussion';
import { discussionMessageKey } from './useDiscussionMessages';

export type ForwardSource = { kind: 'process' | 'run' | 'shipment'; id: string; ownerId: string };

export function useDiscussionSelection(items: DiscussionMessage[], shipment?: string | number) {
  const [keys, setKeys] = useState<string[]>([]);
  const sources = new Map<string, ForwardSource>();
  for (const item of items) {
    const ownerId = item.processNumber ?? item.runId ?? item.shipment_id ?? shipment;
    if (ownerId == null || (!item.text?.trim() && !item.attachment?.length && !item.links?.length)) continue;
    const kind = item.processNumber != null ? 'process' : item.runId != null ? 'run' : 'shipment';
    sources.set(discussionMessageKey(item), { kind, id: String(item.id), ownerId: String(ownerId) });
  }
  const selected = [...sources].filter(([key]) => keys.includes(key));
  useEffect(() => {
    if (selected.length !== keys.length) setKeys(selected.map(([key]) => key));
  }, [selected, keys]);
  function toggle(key: string) {
    setKeys((current) => (current.includes(key) ? current.filter((id) => id !== key) : [...current, key]));
  }
  return {
    sources,
    selected: selected.map(([, source]) => source),
    has: (key: string) => keys.includes(key),
    toggle,
    clear: () => setKeys([]),
  };
}
