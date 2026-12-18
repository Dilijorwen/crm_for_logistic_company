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
import { synchronizeProcessCardNumbers } from '../infrastructure/persistence/nocobase/ProcessCardNumbers';

export async function installProcessCardNumbers(db: Database, transaction: Transaction) {
  await db.sequelize.query("SET LOCAL lock_timeout='5s'", { transaction });
  await lockTripNumbers(db, transaction);
  await db.sequelize.query(
    `CREATE TABLE IF NOT EXISTS logistics_process_cards (
       trip_number integer NOT NULL CHECK (trip_number > 0),
       shipment_id bigint REFERENCES shipments(id) ON DELETE SET NULL,
       card_number integer NOT NULL CHECK (card_number > 0),
       PRIMARY KEY (trip_number, card_number),
       UNIQUE (trip_number, shipment_id)
     );
     CREATE INDEX IF NOT EXISTS logistics_process_cards_shipment_idx ON logistics_process_cards (shipment_id)`,
    { transaction },
  );
  await synchronizeProcessCardNumbers(db, transaction);
}

export default class extends Migration {
  on = 'afterLoad';
  async up() {
    if (this.db.sequelize.getDialect() !== 'postgres') return;
    await this.db.sequelize.transaction((transaction) => installProcessCardNumbers(this.db, transaction));
  }
}
