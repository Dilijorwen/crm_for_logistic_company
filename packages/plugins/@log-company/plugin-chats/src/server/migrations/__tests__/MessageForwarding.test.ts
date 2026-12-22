/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { Database, type MigrationContext } from '@nocobase/database';
import { expect, it } from 'vitest';
import MessageForwarding from '../20261222010000-message-forwarding';

it('сохраняет историю и не допускает повторную пересылку с тем же ключом после обновления', async () => {
  const db = new Database({ dialect: 'sqlite', storage: ':memory:', logging: false });
  try {
    const { sequelize } = db;
    await sequelize.query('create table chat_messages (id integer primary key, text varchar(255))');
    await sequelize.query("insert into chat_messages (text) values ('первое'), ('второе')");
    const context: MigrationContext = { db, sequelize, queryInterface: sequelize.getQueryInterface() };
    const migration = new MessageForwarding(context);
    await migration.up();
    await migration.up();
    const [rows] = await sequelize.query('select text,forwarded_from,forward_key from chat_messages order by id');
    expect(rows).toEqual(['первое', 'второе'].map((text) => ({ text, forwarded_from: null, forward_key: null })));
    const copy = "insert into chat_messages (text,forwarded_from,forward_key) values ('первое','Анна','test-key')";
    await sequelize.query(copy);
    await expect(sequelize.query(copy)).rejects.toMatchObject({ name: 'SequelizeUniqueConstraintError' });
  } finally {
    await db.close();
  }
});
