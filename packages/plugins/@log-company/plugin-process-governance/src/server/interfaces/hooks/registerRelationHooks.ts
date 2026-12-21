/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Database } from '@nocobase/database';
import { extractIdentifier, sameIdentifier, type EntityId } from '../../domain/shared/Identifiers';

interface RelationRecord {
  get(key: string): unknown;
  previous?(key: string): unknown;
}

interface RelationOptions {
  transaction?: unknown;
  context?: unknown;
}

interface Relation<Event> {
  collection: string;
  entityField: string;
  relatedField: string;
  addedEvent: Event;
  removedEvent: Event;
}

export function registerRelationHooks<Event extends string>(
  db: Database,
  { collection, entityField, relatedField, addedEvent, removedEvent }: Relation<Event>,
  write: (event: Event, entityId: EntityId, relatedId: EntityId, options: RelationOptions) => Promise<void>,
  validate?: (model: RelationRecord, options: RelationOptions) => Promise<void>,
) {
  if (validate) {
    db.on(`${collection}.beforeCreate`, validate);
    db.on(`${collection}.beforeUpdate`, validate);
  }

  async function record(event: Event, entity: unknown, related: unknown, options: RelationOptions) {
    const entityId = extractIdentifier(entity);
    const relatedId = extractIdentifier(related);
    if (entityId !== null && relatedId !== null) await write(event, entityId, relatedId, options);
  }

  db.on(`${collection}.afterCreate`, (model: RelationRecord, options: RelationOptions) =>
    record(addedEvent, model.get(entityField), model.get(relatedField), options),
  );
  db.on(`${collection}.afterDestroy`, (model: RelationRecord, options: RelationOptions) =>
    record(removedEvent, model.get(entityField), model.get(relatedField), options),
  );
  db.on(`${collection}.afterUpdate`, async (model: RelationRecord, options: RelationOptions) => {
    const oldEntity = model.previous?.(entityField);
    const oldRelated = model.previous?.(relatedField);
    const newEntity = model.get(entityField);
    const newRelated = model.get(relatedField);
    if (sameIdentifier(oldEntity, newEntity) && sameIdentifier(oldRelated, newRelated)) return;
    await record(removedEvent, oldEntity, oldRelated, options);
    await record(addedEvent, newEntity, newRelated, options);
  });
}
