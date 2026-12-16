/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { describe, expect, it } from 'vitest';
import type { WorkspaceRow } from '../../../../../shared/workspace';
import { groupedTableRows, processKey, synchronizedShipmentSelection, workspaceGroups } from '../workspaceGroups';

const rows: WorkspaceRow[] = [
  { id: '10:100', run_number: 30, shipment_number: 20 },
  { id: '10:101', run_number: 30, shipment_number: 21 },
  { id: '11:100', run_number: 31, shipment_number: 20 },
  { id: '12:0', run_number: 32, shipment_number: null },
];

describe('workspace run groups and shared shipment selection', () => {
  it('groups shipments by their run and retains an empty run', () => {
    const groups = workspaceGroups(rows);
    expect(groups.map((group) => [group.id, group.shipments.length, group.total])).toEqual([
      ['10', 2, 2],
      ['11', 1, 1],
      ['12', 0, 0],
    ]);
    expect(groups[0].shipments[0].id).toBe('10:100');
    expect(groups[1].shipments[0].id).toBe('11:100');
  });

  it('keeps the full accessible count when a filter hides some shipments', () => {
    const groups = workspaceGroups(rows.slice(0, 1), { shipmentCount: 1, runTotals: { '10': 2 }, shipmentRuns: {} });
    expect(groups[0]).toMatchObject({ total: 2 });
    expect(groups[0].shipments).toHaveLength(1);
  });

  it('сворачивает весь процесс в одну строку без данных первой карточки и сохраняет соседнее ТС', () => {
    const trip = { number: 7, runIds: ['10', '11'], shipmentCount: 2 };
    const groups = workspaceGroups(rows, { shipmentCount: 2, runTotals: {}, shipmentRuns: {}, trips: [trip] });
    const key = processKey(trip);
    const projected = groupedTableRows(groups, new Set([key]));
    expect(projected.rows).toEqual([{ id: key, workspaceHeader: true }, rows[3]]);
    expect(projected.cells.get(key)).toMatchObject({ tripSpan: 1, vehicleSpan: 0 });
    expect(groupedTableRows(groups.slice(1), new Set([key])).rows).toEqual(projected.rows);
    expect(groupedTableRows(groups, new Set()).rows).toEqual(rows);
    expect(rows).toHaveLength(4);
  });

  it('сворачивает только выбранную доступную часть процесса с общим номером', () => {
    const trips = [
      { number: 12, runIds: ['10', '12'], shipmentCount: 1 },
      { number: 12, runIds: ['11'], shipmentCount: 1 },
    ];
    const visible = [{ id: '10:100' }, { id: '11:101' }];
    const groups = workspaceGroups(visible, { shipmentCount: 2, runTotals: {}, shipmentRuns: {}, trips });
    const key = processKey({ ...trips[0], runIds: ['12', '10'] });
    const result = groupedTableRows(groups, new Set([key]));
    expect(result.rows).toEqual([{ id: key, workspaceHeader: true }, visible[1]]);
    expect(result.cells.get('11:101')?.vehicleSpan).toBe(1);
  });

  it('keeps only direct pairs and spans the entire chain when expanded', () => {
    const chain = [{ id: '3:3' }, { id: '2:2' }, { id: '2:3' }, { id: '1:2' }];
    const groups = workspaceGroups(chain, {
      shipmentCount: 2,
      runTotals: {},
      shipmentRuns: {},
      trips: [{ number: 12, runIds: ['3', '2', '1'], shipmentCount: 2 }],
    });
    const projected = groupedTableRows(groups, new Set());
    expect(projected.rows).toEqual(chain);
    expect(projected.cells.get('3:3')?.tripSpan).toBe(4);
    expect(projected.cells.get('2:2')?.vehicleSpan).toBe(2);
    expect(projected.cells.get('2:3')?.vehicleSpan).toBe(0);
  });

  it('selects every occurrence of a shipment and deselects them together', () => {
    const selected = synchronizedShipmentSelection([], [rows[0]], rows);
    expect(selected.map((row) => row.id)).toEqual(['10:100', '11:100']);
    expect(synchronizedShipmentSelection(selected, [rows[2]], rows)).toEqual([]);
    expect(synchronizedShipmentSelection(selected, [rows[0]], rows)).toEqual([]);
  });

  it('does not select empty runs or synthetic headers and preserves other shipments', () => {
    const selected = synchronizedShipmentSelection([], rows, rows);
    expect(selected.map((row) => row.id)).toEqual(['10:100', '10:101', '11:100']);
    const next = synchronizedShipmentSelection(selected, [rows[1], rows[2]], rows);
    expect(next.map((row) => row.id)).toEqual(['10:101']);
    expect(synchronizedShipmentSelection([], [{ id: 'run:10', workspaceHeader: true }, rows[3]], rows)).toEqual([]);
  });
});
