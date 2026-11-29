/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Plugin } from '@nocobase/server';
import { expect, it, vi } from 'vitest';
import type { DocumentAccessRule } from '../../../../contracts/processDocuments';
import { NocoBaseDocumentSectionRules } from '../NocoBaseDocumentSectionRules';

it('отклоняет сохранение устаревшего набора прав после первого изменения', async () => {
  const transaction = {};
  let stored: DocumentAccessRule[] = [];
  const model = {
    findByPk: vi.fn(async () => ({ get: () => stored })),
    upsert: vi.fn(async ({ rules }: { rules: DocumentAccessRule[] }) => {
      stored = rules;
    }),
  };
  const query = vi.fn();
  const plugin = {
    db: {
      getCollection: () => ({ model }),
      sequelize: {
        query,
        transaction: (callback: (value: object) => Promise<void>) => callback(transaction),
      },
    },
  } as unknown as Plugin;
  const sections = new NocoBaseDocumentSectionRules(plugin);
  const initial: DocumentAccessRule[] = [];
  const first: DocumentAccessRule[] = [{ kind: 'role', subject: 'manager', rights: { read: true, write: false } }];
  const second: DocumentAccessRule[] = [{ kind: 'role', subject: 'clerk', rights: { read: false } }];
  await sections.save('ved', '10', first, initial);
  await expect(sections.save('ved', '10', second, initial)).rejects.toMatchObject({ code: 'DOCUMENT_ACCESS_CONFLICT' });
  expect(stored).toEqual(first);
  expect(model.upsert).toHaveBeenCalledTimes(1);
});
