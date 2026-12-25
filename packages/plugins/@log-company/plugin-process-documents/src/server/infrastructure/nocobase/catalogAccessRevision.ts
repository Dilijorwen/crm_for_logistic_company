/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { createHash } from 'node:crypto';
import type { Database } from '@nocobase/database';
import { QueryTypes } from 'sequelize';
import type { DocumentAccessRule, FolderAccess, FolderGrant } from '../../../contracts/processDocuments';
import type { DocumentActor } from '../../application/ports/ProcessDocumentsRepository';

export async function catalogAccessRevision(database: Database, actor: DocumentActor) {
  const roles = [...(actor.roles ?? [])].sort();
  const digest = createHash('sha256').update(JSON.stringify([actor.userId, actor.isRoot, roles]));
  if (actor.isRoot) return digest.digest('hex');
  const rows = await database.sequelize.query<{ id: string; grants: FolderAccess | DocumentAccessRule[] }>(
    `SELECT id, rules AS grants FROM process_document_section_rules
     UNION ALL
     SELECT 'folder:' || id, access_grants FROM process_document_folders WHERE access_grants IS NOT NULL
     ORDER BY id`,
    { type: QueryTypes.SELECT },
  );
  for (const { id, grants } of rows) {
    if (!grants) continue;
    const rules: (FolderGrant | DocumentAccessRule)[] = Array.isArray(grants) ? grants : grants.rules;
    const matching = rules.filter(({ kind, subject }) =>
      kind === 'user' ? subject === actor.userId : roles.includes(subject),
    );
    const restricted = Array.isArray(grants) ? id.startsWith('folder:') : grants.defaultAllow === false;
    // An empty override may still replace the old allFiles policy for this branch.
    if (!matching.length && !restricted && !id.startsWith('vedLegacy:') && !id.startsWith('companyFiles:')) continue;
    digest.update(JSON.stringify([id, restricted, matching]));
  }
  return digest.digest('hex');
}
