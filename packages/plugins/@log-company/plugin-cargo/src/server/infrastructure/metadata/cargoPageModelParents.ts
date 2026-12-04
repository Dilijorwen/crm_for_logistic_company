/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Database, Transaction } from '@nocobase/database';

const cargoPageRoots = ['lccargoorders', 'lccargoorderstab', 'lcrussianclients', 'lcrussianclientstab'];

export async function fillCargoPageModelParents(db: Database, transaction?: Transaction, roots = cargoPageRoots) {
  // FlowEngine 2.0 stores the tree edges for nested upserts, but loads a page's parentId from its options.
  await db.sequelize.query(
    `UPDATE "flowModels" AS model
        SET "options" = jsonb_set(model."options"::jsonb, '{parentId}', to_jsonb(parent."ancestor"))
       FROM "flowModelTreePath" AS parent
      WHERE parent."descendant" = model."uid" AND parent."depth" = 1
        AND model."options"->>'parentId' IS NULL
        AND EXISTS (
          SELECT 1 FROM "flowModelTreePath" AS path
           WHERE path."descendant" = model."uid" AND path."depth" > 0
             AND path."ancestor" IN (:roots)
        )`,
    { replacements: { roots }, transaction },
  );
}
