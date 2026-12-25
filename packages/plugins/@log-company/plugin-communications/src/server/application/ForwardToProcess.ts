/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Reference } from './ForwardFiles';
export type Content = 'text' | 'files' | 'both';
export interface Item {
  messageId: string;
  attachmentIds?: string[];
  textOnly?: true;
}
export interface ChatFile {
  id: string;
  fileName: string;
  size: number;
}
export interface ForwardMessage {
  id: string;
  text: string;
  forwardedFrom?: string;
  files?: ChatFile[];
  links?: Reference[];
}
export interface ProcessTarget {
  runId: string;
  processNumber: number;
}
export interface ChatSelection {
  chatId: string;
  messageIds: string[];
  items?: Item[];
}

type Failure = 'changed' | 'denied' | 'conflict' | 'unavailable';
class Rejected extends Error {
  constructor(readonly reason: Failure) {
    super(reason);
  }
}

interface Ports<T> {
  transaction<R>(work: (tx: T) => Promise<R>): Promise<R>;
  digest(text: string): string;
  options(number?: number, content?: Content): Promise<ProcessTarget[]>;
  read(chatId: string, ids: string[], tx?: T, items?: Item[]): Promise<ForwardMessage[] | undefined>;
  publish(
    target: ProcessTarget,
    messages: ForwardMessage[],
    requestId: string,
    version: string,
    tx: T,
  ): Promise<'ok' | Failure>;
}

export class ForwardToProcess<T> {
  constructor(private readonly ports: Ports<T>) {}

  options(number?: number, content?: Content) {
    return this.ports.options(number, content);
  }

  private async load({ chatId, messageIds, items }: ChatSelection, tx?: T) {
    const rows = await this.ports.read(chatId, messageIds, tx, items);
    if (
      !rows?.length ||
      rows.length !== messageIds.length ||
      rows.some((row) => (!row.text.trim() && !row.files?.length && !row.links?.length) || row.text.length > 10000)
    )
      return;
    return { rows, version: this.ports.digest(JSON.stringify([chatId, rows])) };
  }

  async preview(source: ChatSelection) {
    const current = await this.load(source);
    if (current) return { texts: current.rows.map((row) => row.text), version: current.version };
  }

  async send(input: ChatSelection & ProcessTarget & { version: string; requestId: string }) {
    try {
      return await this.ports.transaction(async (tx) => {
        const current = await this.load(input, tx);
        if (!current) return 'denied' as const;
        if (input.version !== current.version) return 'changed' as const;
        const { runId, processNumber, requestId } = input;
        const fingerprint = this.ports.digest(JSON.stringify([current.version, runId, processNumber]));
        const result = await this.ports.publish({ runId, processNumber }, current.rows, requestId, fingerprint, tx);
        if (result !== 'ok') throw new Rejected(result);
        return result;
      });
    } catch (error) {
      if (error instanceof Rejected) return error.reason;
      throw error;
    }
  }
}
