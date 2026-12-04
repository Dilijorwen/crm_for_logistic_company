/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { Migration } from '@nocobase/server';
import { get, set, cloneDeep } from 'lodash';
import russianClients from '../collections/russianClients';
import { fillCargoPageModelParents } from '../infrastructure/metadata/cargoPageModelParents';
import { upgradeRussianClientsTable } from '../infrastructure/metadata/upgradeRussianClientsTable';

export default class extends Migration {
  on = 'afterSync';

  async up() {
    await this.db.sequelize.transaction(async (transaction) => {
      const oldTitle = 'Русские клиенты';
      const values = { title: 'Русские' };
      await this.db.getRepository('desktopRoutes').update({
        filter: { schemaUid: { $in: ['lcrussianclients', 'lcrussianclientstab'] }, title: oldTitle },
        values,
        transaction,
      });
      const collection = await this.db
        .getRepository('collections')
        .findOne({ filter: { name: russianClients.name }, transaction });
      if (collection) {
        if (collection.get('title') === oldTitle) await collection.update(values, { transaction });
        // NocoBase only imports fields into the collection manager on the first install.
        const fields = this.db.getRepository('fields');
        for (const field of russianClients.fields || []) {
          const { name, type, interface: fieldInterface, ...options } = field;
          if (name === 'id') continue;
          const filter = { name, collectionName: russianClients.name };
          const saved = await fields.findOne({ filter, transaction });
          if (!saved) {
            await fields.create({
              values: { ...filter, key: 'lccargoclients' + name, type, interface: fieldInterface, options },
              hooks: false,
              transaction,
            });
          } else if (name === 'name') {
            const previous = saved.get('options') as Record<string, unknown>;
            if (get(previous, 'uiSchema.title') === 'Клиент') {
              await saved.update(
                { options: set(cloneDeep(previous), 'uiSchema.title', 'Название') },
                { hooks: false, transaction },
              );
            }
          }
        }
      }
      await upgradeRussianClientsTable(this.db, transaction);
      await fillCargoPageModelParents(this.db, transaction);
    });
  }
}
