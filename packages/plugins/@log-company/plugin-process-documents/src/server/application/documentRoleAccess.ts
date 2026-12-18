/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { ProcessDocumentsError } from '../domain/documents/DocumentErrors';
import type { DocumentActor } from './ports/ProcessDocumentsRepository';

// Keep the employee's personal exceptions on each path through the role hierarchy.
export function actorsByRole(actor: DocumentActor): DocumentActor[] {
  if (actor.isRoot || !actor.roles || actor.roles.length < 2) return [actor];
  return actor.roles.map((role) => ({ ...actor, roles: [role] }));
}

export async function allowedActors(actors: DocumentActor[], check: (candidate: DocumentActor) => Promise<void>) {
  const allowed: DocumentActor[] = [];
  let denied: ProcessDocumentsError | undefined;
  for (const candidate of actors) {
    try {
      await check(candidate);
      allowed.push(candidate);
    } catch (error) {
      if (
        !(error instanceof ProcessDocumentsError) ||
        !['SHIPMENT_ACCESS_DENIED', 'DOCUMENT_ACCESS_DENIED', 'DRAFT_ACCESS_DENIED'].includes(error.code)
      )
        throw error;
      denied = error;
    }
  }
  if (!allowed.length && denied) throw denied;
  return allowed;
}
