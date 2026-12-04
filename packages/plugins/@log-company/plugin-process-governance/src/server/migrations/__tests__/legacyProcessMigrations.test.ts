/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { describe, expect, it, vi } from 'vitest';
import BackfillProcessTitles from '../20260702090000-process-history-and-title-backfill';
import AddProcessNumbers from '../20260703030000-process-number-title';
import CompactProcessNumbers from '../20260714070000-compact-process-numbers';

describe.each([BackfillProcessTitles, AddProcessNumbers, CompactProcessNumbers])(
  'legacy process migration %#',
  (Migration) => {
    function setup(hasLegacyTable: boolean) {
      const tableExists = vi.fn().mockResolvedValue(hasLegacyTable);
      const query = vi.fn().mockResolvedValue(undefined);
      const db = {
        getCollection: vi.fn(),
        sequelize: { query, getQueryInterface: () => ({ tableExists }) },
      };
      const migration = new Migration({ db } as unknown as ConstructorParameters<typeof Migration>[0]);
      return { migration, query, tableExists };
    }

    it('skips legacy SQL on a database without customs processes', async () => {
      const { migration, query, tableExists } = setup(false);

      await migration.up();

      expect(tableExists).toHaveBeenCalledWith('customs_processes');
      expect(query).not.toHaveBeenCalled();
    });

    it('still backfills titles when the legacy table exists', async () => {
      const { migration, query } = setup(true);

      await migration.up();

      expect(query).toHaveBeenCalledWith(expect.stringContaining('UPDATE customs_processes AS cp'));
    });
  },
);
