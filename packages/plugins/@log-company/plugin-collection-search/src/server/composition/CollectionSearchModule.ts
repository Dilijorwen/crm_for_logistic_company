/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Context } from '@nocobase/actions';
/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { SearchCurrentCollection } from '../application/SearchCurrentCollection';
import { NocoBaseCollectionSearchGateway } from '../infrastructure/persistence/nocobase/NocoBaseCollectionSearchGateway';
import type { Plugin } from '@nocobase/server';
import { NocoBaseSearchIndexRepository } from '../infrastructure/persistence/nocobase/NocoBaseSearchIndexRepository';
import {
  COLLECTION_SEARCH_OPERATOR,
  NocoBaseIndexedSearchOperator,
} from '../infrastructure/persistence/nocobase/NocoBaseIndexedSearchOperator';
import { CollectionSearchIndexSubscriber } from '../interfaces/hooks/CollectionSearchIndexSubscriber';
import { CollectionSearchController, type SearchDataSource } from '../interfaces/http/CollectionSearchController';
import { AuthorizeSearchConfigurationChange } from '../application/AuthorizeSearchConfigurationChange';
import { NocoBaseSearchFlowModelRepository } from '../infrastructure/persistence/nocobase/NocoBaseSearchFlowModelRepository';
import { SearchConfigurationGuard } from '../interfaces/http/SearchConfigurationGuard';

export class CollectionSearchModule {
  constructor(private readonly plugin: Plugin) {}

  initialize(): void {
    const indexRepository = new NocoBaseSearchIndexRepository(this.plugin);
    const indexedSearch = new NocoBaseIndexedSearchOperator(this.plugin.db);
    const controller = new CollectionSearchController(
      this.plugin,
      (context, dataSource) =>
        new SearchCurrentCollection(new NocoBaseCollectionSearchGateway(context, dataSource, indexRepository)),
      indexedSearch,
    );
    const configurationGuard = new SearchConfigurationGuard(
      new AuthorizeSearchConfigurationChange(new NocoBaseSearchFlowModelRepository(this.plugin.db)),
    );
    this.plugin.app.resourceManager.use((context, next) => configurationGuard.handle(context as Context, next), {
      tag: 'log-company.collection-search-root-settings',
      after: 'acl',
    });
    this.plugin.app.dataSourceManager.afterAddDataSource((dataSource) => {
      const searchDataSource = dataSource as unknown as SearchDataSource;
      const sourceDatabase = searchDataSource.collectionManager.db;
      if (
        !sourceDatabase ||
        sourceDatabase.sequelize !== this.plugin.db.sequelize ||
        sourceDatabase.sequelize.getDialect() !== 'postgres'
      ) {
        return;
      }
      sourceDatabase.registerOperators({ [COLLECTION_SEARCH_OPERATOR]: indexedSearch.operator });
      controller.register(searchDataSource);
      new CollectionSearchIndexSubscriber(searchDataSource, indexRepository).register();
    });
    this.plugin.app.on('afterStart', async () => {
      await indexRepository.loadReadyStates();
    });
  }
}
