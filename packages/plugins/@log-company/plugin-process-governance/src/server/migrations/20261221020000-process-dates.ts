/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Database, Transaction } from '@nocobase/database';
import { Migration } from '@nocobase/server';
import { lockTripNumbers } from '../infrastructure/persistence/nocobase/TransportTripNumbers';

export default class extends Migration {
  on = 'afterLoad';

  async up() {
    if (this.db.sequelize.getDialect() !== 'postgres') return;
    await this.db.sequelize.transaction(async (transaction) => {
      await this.db.sequelize.query("SET LOCAL lock_timeout='5s'", { transaction });
      await lockTripNumbers(this.db, transaction);
      // A number outlives individual vehicles. Preserve an unknown historical date as NULL.
      await this.db.sequelize.query(
        `CREATE TABLE IF NOT EXISTS logistics_process_dates (
          trip_number integer PRIMARY KEY CHECK (trip_number > 0),
          created_at timestamptz DEFAULT statement_timestamp()
        );
        INSERT INTO logistics_process_dates(trip_number, created_at)
        SELECT membership.trip_number, MIN(run."createdAt")
        FROM logistics_trip_memberships membership
        JOIN transport_runs run ON run.id = membership.transport_run_id
        GROUP BY membership.trip_number
        ON CONFLICT (trip_number) DO NOTHING`,
        { transaction },
      );
    });
  }
}
