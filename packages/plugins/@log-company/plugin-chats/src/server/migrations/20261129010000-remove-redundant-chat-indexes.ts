/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { Migration } from '@nocobase/server';

const REDUNDANT_INDEXES = [
  { table: 'chats', index: 'chats_direct_key_unique', column: 'direct_key' },
  { table: 'chat_message_attachments', index: 'chat_message_attachments_storage_key_unique', column: 'storage_key' },
] as const;

export default class extends Migration {
  on = 'afterSync';

  async up(): Promise<void> {
    if (this.db.sequelize.getDialect() !== 'postgres') return;
    await this.db.sequelize.transaction(async (transaction) => {
      await this.db.sequelize.query("SET LOCAL lock_timeout = '5s'", { transaction });
      for (const definition of REDUNDANT_INDEXES) {
        await this.db.sequelize.query(
          `
          DO $$
          DECLARE target_table regclass := to_regclass(format('%I.%I', current_schema(), '${definition.table}'));
          BEGIN
            IF target_table IS NULL THEN RETURN; END IF;
            EXECUTE format('LOCK TABLE %s IN SHARE UPDATE EXCLUSIVE MODE', target_table);
            IF EXISTS (
              SELECT 1 FROM pg_index redundant
              JOIN pg_class index_class ON index_class.oid = redundant.indexrelid
              JOIN pg_index retained ON retained.indrelid = redundant.indrelid
              JOIN pg_class retained_class ON retained_class.oid = retained.indexrelid
              JOIN pg_constraint constraint_definition ON constraint_definition.conindid = retained.indexrelid
                AND constraint_definition.contype IN ('p', 'u')
              WHERE redundant.indrelid = target_table
                AND index_class.relname = '${definition.index}'
                AND redundant.indexrelid <> retained.indexrelid
                AND redundant.indisunique AND NOT redundant.indisprimary
                AND NOT redundant.indisreplident AND NOT redundant.indisclustered
                AND redundant.indisvalid AND redundant.indisready
                AND retained.indisunique AND retained.indisvalid AND retained.indisready
                AND redundant.indkey = retained.indkey
                AND redundant.indclass = retained.indclass
                AND redundant.indcollation = retained.indcollation
                AND redundant.indoption = retained.indoption
                AND redundant.indnkeyatts = retained.indnkeyatts
                AND redundant.indnatts = retained.indnatts
                AND redundant.indnullsnotdistinct = retained.indnullsnotdistinct
                AND redundant.indimmediate = retained.indimmediate
                AND index_class.relam = retained_class.relam
                AND redundant.indpred::text IS NOT DISTINCT FROM retained.indpred::text
                AND redundant.indexprs::text IS NOT DISTINCT FROM retained.indexprs::text
                AND NOT EXISTS (SELECT 1 FROM pg_constraint dependency WHERE dependency.conindid = redundant.indexrelid)
            ) THEN
              EXECUTE format('DROP INDEX %I.%I', current_schema(), '${definition.index}');
            END IF;
            IF to_regclass(format('%I.%I', current_schema(), '${definition.index}')) IS NULL
              AND to_regclass(format('%I.collections', current_schema())) IS NOT NULL
              AND EXISTS (
                SELECT 1 FROM pg_index retained
                JOIN pg_constraint constraint_definition ON constraint_definition.conindid = retained.indexrelid
                  AND constraint_definition.contype IN ('p', 'u')
                WHERE retained.indrelid = target_table
                  AND retained.indisunique AND retained.indisvalid AND retained.indisready AND retained.indimmediate
                  AND retained.indnkeyatts = 1 AND retained.indnatts = 1 AND NOT retained.indnullsnotdistinct
                  AND retained.indpred IS NULL AND retained.indexprs IS NULL
                  AND pg_get_indexdef(retained.indexrelid, 1, TRUE) = quote_ident('${definition.column}')
              ) THEN
              UPDATE collections SET options = jsonb_set(options::jsonb, '{indexes}', (
                SELECT COALESCE(jsonb_agg(entry ORDER BY ordinal), '[]'::jsonb)
                FROM jsonb_array_elements(options::jsonb->'indexes') WITH ORDINALITY AS entries(entry, ordinal)
                WHERE (
                  entry->>'name' = '${definition.index}'
                  AND entry->'fields' = jsonb_build_array('${definition.column}')
                  AND entry->'unique' = 'true'::jsonb
                  AND COALESCE(entry->>'type', '') IN ('', 'BTREE', 'btree')
                  AND (entry->'parser' IS NULL OR entry->'parser' = 'null'::jsonb)
                  AND entry - ARRAY['name', 'fields', 'unique', 'type', 'parser'] = '{}'::jsonb
                ) IS NOT TRUE
              ))
              WHERE name = '${definition.table}' AND jsonb_typeof(options::jsonb->'indexes') = 'array';
            END IF;
          END $$;
        `,
          { transaction },
        );
      }
    });
  }

  async down(): Promise<void> {
    if (this.db.sequelize.getDialect() !== 'postgres') return;
    await this.db.sequelize.transaction(async (transaction) => {
      await this.db.sequelize.query("SET LOCAL lock_timeout = '5s'", { transaction });
      await this.db.sequelize.query('CREATE UNIQUE INDEX IF NOT EXISTS chats_direct_key_unique ON chats(direct_key)', {
        transaction,
      });
      await this.db.sequelize.query(
        'CREATE UNIQUE INDEX IF NOT EXISTS chat_message_attachments_storage_key_unique ON chat_message_attachments(storage_key)',
        { transaction },
      );
    });
  }
}
