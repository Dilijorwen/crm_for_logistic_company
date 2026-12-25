/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { createMockDatabase } from '@nocobase/database';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DiscussionSources } from '../DiscussionSources';
import type { Permission, RunDiscussionContext } from '../DiscussionAccess';

let db: Awaited<ReturnType<typeof createMockDatabase>>;
let sources: DiscussionSources;
function reader(acl: Record<string, Permission | null> = {}) {
  return {
    state: { currentUser: { id: 5 } },
    get: vi.fn(),
    can: ({ resource }: { resource: string }) => (resource in acl ? acl[resource] : {}),
  } as unknown as RunDiscussionContext;
}

const processComment = { kind: 'process' as const, id: '1', ownerId: '47' };
const shipmentComment = { kind: 'shipment' as const, id: '1', ownerId: '1' };
const vehicleComment = { kind: 'run' as const, id: '2', ownerId: '2' };

beforeEach(async () => {
  db = await createMockDatabase({ dialect: 'sqlite', storage: ':memory:' });
  const fixtures = {
    users: [{ nickname: 'Автор', username: 'author' }],
    shipments: [{ shipment_number: 'П-33' }],
    transport_runs: [{ registration_number_input: 'А123ВС' }, { registration_number_input: 'В555ВС' }],
    transport_run_shipments: [{ transport_run_id: 1, shipment_id: 1 }],
    logistics_trip_memberships: [
      { transport_run_id: 1, trip_number: 47 },
      { transport_run_id: 2, trip_number: 47 },
    ],
    shipment_comments: [{ shipment_id: 1, createdById: 1, text: 'От поставки' }],
    transport_run_comments: [
      {
        text: 'Проверьте @',
        process_number: 47,
        transport_run_id: null,
        createdById: 1,
        mention_data: { refs: [{ type: 'cargo', id: '777', offset: 10 }] },
      },
      { text: 'От машины', process_number: null, transport_run_id: 2, createdById: 1, mention_data: null },
    ],
  };
  for (const [name, rows] of Object.entries(fixtures)) {
    db.collection({
      name,
      fields: Object.entries(rows[0]).map(([field, value]) => ({
        name: field,
        type: typeof value === 'string' ? 'string' : field === 'mention_data' ? 'json' : 'integer',
      })),
    });
  }
  await db.sync();
  for (const [name, rows] of Object.entries(fixtures)) await db.getRepository(name).create({ values: rows });
  sources = new DiscussionSources(db);
});
afterEach(async () => db.close());

describe('Чтение источников пересылки', () => {
  it('проверяет владельца, конкретный комментарий и право поля, разделяет одинаковые ID', async () => {
    expect(await sources.read(reader(), processComment)).toMatchObject({ kind: 'run', text: 'Проверьте [упоминание]' });
    expect(await sources.read(reader(), shipmentComment)).toMatchObject({ kind: 'shipment', text: 'От поставки' });
    expect(await sources.read(reader(), vehicleComment)).toMatchObject({ text: 'От машины' });
    for (const item of [processComment, shipmentComment, vehicleComment]) {
      expect(await sources.read(reader(), { ...item, ownerId: '77' })).toBeUndefined();
      expect(
        await sources.read(reader({ shipment_comments: { params: { blacklist: ['text'] } } }), item),
      ).toBeUndefined();
      expect(
        await sources.read(reader({ shipment_comments: { params: { filter: { id: 77 } } } }), item),
      ).toBeUndefined();
    }
    expect(await sources.read(reader({ shipments: null }), shipmentComment)).toBeUndefined();
    expect(await sources.read(reader({ transport_runs: null }), processComment)).toBeUndefined();
    expect(await sources.read(reader(), { ...processComment, kind: 'run' })).toBeUndefined();
    const before = await sources.read(reader(), shipmentComment);
    await db.getRepository('shipment_comments').update({ filterByTk: 1, values: { text: 'Изменённый текст' } });
    expect((await sources.read(reader(), shipmentComment))?.version).not.toEqual(before?.version);
  });

  it('не раскрывает скрытого автора и реквизиты, заново находит доступное ТС после переноса и удаления', async () => {
    const source = { kind: 'run' as const, id: '1' };
    const keys = [source, shipmentComment, vehicleComment];
    expect(await sources.details(reader(), keys)).toHaveLength(3);
    const limited = reader({
      shipment_comments: { params: { fields: ['text'] } },
      shipments: { params: { fields: ['id'] } },
      transport_runs: { params: { filter: { id: 2 } } },
    });
    const batch = await sources.details(limited, keys);
    expect(batch[0]).toEqual({ kind: 'shipment', id: '1', label: 'Карточка ДТ' });
    expect(JSON.stringify(batch)).not.toContain('Автор');
    expect(await sources.open(limited, source)).toContain('2%3A0?discussionComment=1');
    expect(await sources.open(reader(), shipmentComment)).toContain('filterbytk/1/sourceid/1?discussionComment=1');
    await db
      .getRepository('transport_run_comments')
      .update({ filterByTk: 1, values: { process_number: null, transport_run_id: 1 } });
    expect(await sources.open(limited, source)).toBeUndefined();
    expect(await sources.open(reader(), source)).toContain('1%3A0?discussionComment=1');
    await db.getRepository('transport_run_comments').destroy({ filterByTk: 1 });
    expect(await sources.details(reader(), [source])).toEqual([]);
    expect(await sources.open(reader(), source)).toBeUndefined();
  });
});
