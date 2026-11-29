/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Context } from '@nocobase/actions';
import type { Collection, Database } from '@nocobase/database';
import type {
  CollectionSearchDescriptor,
  CollectionSearchGateway,
  SearchRelationAccess,
  SearchRelationDescriptor,
} from '../../../application/ports/CollectionSearchGateway';
import { describeCollection, isSearchStorage, NocoBaseSearchIndexRepository } from './NocoBaseSearchIndexRepository';

interface CurrentRepository {
  collection?: Collection;
  targetCollection?: Collection;
}

type SearchContext = Context & {
  getCurrentRepository?: () => CurrentRepository;
};

interface SearchDataSource {
  name: string;
  collectionManager: {
    db?: Database;
  };
  acl: { getActionParams(context: Context): Promise<void> };
}

interface SearchReadPermission {
  skip?: boolean;
  can?: { params?: SearchReadParams } | null;
  parsedParams?: SearchReadParams;
}

interface SearchReadParams {
  fields?: string[];
  except?: string[];
  filter?: unknown;
}

export class NocoBaseCollectionSearchGateway implements CollectionSearchGateway {
  constructor(
    private readonly context: SearchContext,
    private readonly dataSource: SearchDataSource,
    private readonly indexRepository: NocoBaseSearchIndexRepository,
  ) {}

  async describeCurrentCollection(): Promise<CollectionSearchDescriptor | null> {
    const collection = this.currentCollection();
    if (!collection || isSearchStorage(collection.name)) {
      return null;
    }
    const descriptor = describeCollection(collection, this.dataSource.name);
    if (!descriptor) {
      return null;
    }
    return descriptor;
  }

  async ensureIndex(descriptor: CollectionSearchDescriptor): Promise<void> {
    const database = this.sourceDatabase();
    const collection = this.currentCollection();
    if (!database || !collection) {
      return;
    }
    await this.indexRepository.ensureSynchronized(descriptor, database, collection);
  }

  async getRelationAccess(
    relation: SearchRelationDescriptor,
    titleField: string,
  ): Promise<SearchRelationAccess | null> {
    const target = this.sourceDatabase()?.getCollection(relation.targetCollectionName);
    if (!target) return null;
    // Use the same ACL middleware as a native list, including role scopes and dynamic filters.
    const context: Context = Object.assign(Object.create(this.context), {
      database: target.db,
      action: {
        name: 'list',
        actionName: 'list',
        resourceName: target.name,
        params: {},
        mergeParams() {
          // The middleware's resolved parameters are read from permission.parsedParams below.
        },
      },
      getCurrentRepository: () => target.repository,
    });
    try {
      await this.dataSource.acl.getActionParams(context);
    } catch (error) {
      if (error instanceof Error && 'status' in error && (error.status === 403 || error.status === 401)) return null;
      throw error;
    }
    const permission: SearchReadPermission | undefined = context.permission;
    if (!permission?.can && !permission?.skip) return null;
    const params = permission.parsedParams ?? permission.can?.params;
    if ((params?.fields && !params.fields.includes(titleField)) || params?.except?.includes(titleField)) return null;
    return {
      fieldName: relation.fieldName,
      targetCollectionName: relation.targetCollectionName,
      targetKey: relation.targetKey,
      rowFilter: params?.filter,
    };
  }

  private sourceDatabase(): Database | undefined {
    return this.dataSource.collectionManager.db;
  }

  private currentCollection(): Collection | undefined {
    const repository = this.context.getCurrentRepository?.();
    return repository?.targetCollection ?? repository?.collection;
  }
}
