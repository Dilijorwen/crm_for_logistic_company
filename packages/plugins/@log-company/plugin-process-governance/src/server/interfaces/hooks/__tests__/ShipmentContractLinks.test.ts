/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { createMockDatabase, Database, type BelongsToManyRepository } from '@nocobase/database';
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Plugin } from '@nocobase/server';
import { ValidateShipmentContract } from '../../../application/logistics/ValidateShipmentContract';
import { NocoBaseLogisticsRepository } from '../../../infrastructure/persistence/nocobase/NocoBaseLogisticsRepository';
import { LogisticsHooks, type LogisticsHookActions } from '../LogisticsHooks';

describe('связь импортёра и контракта поставки', () => {
  const postgres = process.env.LOGISTICS_POSTGRES_INTEGRATION === '1' && process.env.DB_DIALECT === 'postgres';
  let db: Database;
  let schema: string;
  const pair = { importer_id: 1, contract_id: 1 };

  beforeEach(async () => {
    if (postgres) {
      if (
        !process.env.DB_DATABASE?.startsWith('logistics_test_') ||
        !process.env.DB_TEST_PREFIX?.startsWith('logistics_test')
      ) {
        throw new Error('Для проверки нужна отдельная база logistics_test_.');
      }
      schema = 'logistics_fixture_' + randomUUID().replaceAll('-', '');
      db = await createMockDatabase({ schema });
      db.on('afterConnect', async (client: { query(sql: string): Promise<unknown> }) => {
        await client.query('set search_path to ' + schema);
      });
    } else {
      db = new Database({ dialect: 'sqlite', storage: ':memory:', logging: false });
    }
    db.collection({
      name: 'importer_contracts',
      autoGenId: false,
      timestamps: false,
      isThrough: true,
      fields: [
        { type: 'bigInt', name: 'contract_id' },
        { type: 'bigInt', name: 'importer_id' },
      ],
    });
    db.collection({
      name: 'our_companies',
      fields: [
        {
          type: 'belongsToMany',
          name: 'contracts',
          target: 'contracts',
          through: 'importer_contracts',
          foreignKey: 'importer_id',
          otherKey: 'contract_id',
        },
      ],
    });
    db.collection({
      name: 'contracts',
      fields: [
        {
          type: 'belongsToMany',
          name: 'importers',
          target: 'our_companies',
          through: 'importer_contracts',
          foreignKey: 'contract_id',
          otherKey: 'importer_id',
        },
      ],
    });
    db.collection({
      name: 'shipments',
      fields: [
        { type: 'bigInt', name: 'contract_id' },
        { type: 'bigInt', name: 'company_id' },
      ],
    });
    await db.sync();
    for (const id of [1, 2]) await db.getRepository('our_companies').create({ values: { id } });
    await db.getRepository('contracts').create({ values: { importers: [1, 2] } });
    await db.getRepository('shipments').create({ values: { company_id: 1, contract_id: 1 } });
    const plugin = { db } as unknown as Plugin;
    const repository = new NocoBaseLogisticsRepository(plugin);
    new LogisticsHooks(plugin, repository, {
      validateShipmentContract: new ValidateShipmentContract(repository),
    } as LogisticsHookActions).register();
  });

  afterEach(async () => {
    try {
      if (postgres && db) await db.sequelize.query('drop schema if exists ' + schema + ' cascade');
    } finally {
      await db?.close();
    }
  });

  it.runIf(postgres)('блокирует отвязку на время назначения поставке нового импортёра', async () => {
    const repository = new NocoBaseLogisticsRepository({ db } as unknown as Plugin);
    const links = db.getRepository('importer_contracts');
    await db.sequelize.transaction(async (transaction) => {
      await new ValidateShipmentContract(repository).execute({ companyId: 2, contractId: 1, transaction });
      await expect(
        db.sequelize.transaction(async (other) => {
          await db.sequelize.query("SET LOCAL lock_timeout = '300ms'", { transaction: other });
          await links.destroy({ filter: { importer_id: 2 }, transaction: other });
        }),
      ).rejects.toMatchObject({ original: { code: '55P03' } });
      await db.sequelize.query('UPDATE shipments SET company_id = 2 WHERE company_id = 1', { transaction });
    });
    await expect(links.destroy({ filter: { importer_id: 2 } })).rejects.toMatchObject({ status: 409 });
  });

  it('сохраняет обе связи при попытке очистить список из карточки договора', async () => {
    await expect(
      db.getRepository('contracts').update({ filterByTk: 1, values: { importers: [] } }),
    ).rejects.toMatchObject({ status: 409 });
    expect(await db.getRepository('importer_contracts').count()).toBe(2);
  });

  it.each(['contracts.importers', 'our_companies.contracts'])('защищает удаление со стороны %s', async (path) => {
    await expect(db.getRepository<BelongsToManyRepository>(path, 1).remove(1)).rejects.toMatchObject({ status: 409 });
    expect(await db.getRepository('importer_contracts').count({ filter: pair })).toBe(1);
  });

  it('защищает прямое удаление и замену пары и разрешает удаление неиспользуемой связи', async () => {
    const links = db.getRepository('importer_contracts');
    await links.destroy({ filter: { importer_id: 2 } });
    await expect(links.destroy({ filter: pair, individualHooks: false })).rejects.toMatchObject({ status: 409 });
    await expect(links.update({ filter: pair, values: { importer_id: 2 } })).rejects.toMatchObject({ status: 409 });
    expect(await links.count({ filter: pair })).toBe(1);
  });
});
