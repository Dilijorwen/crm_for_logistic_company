/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { describe, expect, it } from 'vitest';
import { workspaceTripPage, type WorkspaceLink } from '../WorkspaceTripPage';

const link = (run: number, shipment: number | null, createdAt = run): WorkspaceLink => ({
  runId: String(run),
  shipmentId: shipment === null ? null : String(shipment),
  createdAt,
});
const firstPage = { page: 1, pageSize: 1, tripOrder: 'recent', tripFilter: 'all' } as const;

describe('Состав и порядок рейсов', () => {
  it('меняет порядок ТС внутри процесса, сохраняя сортировку процессов по последнему добавленному ТС', () => {
    const links = [link(80, 5, 1), link(10, 5, 4), link(30, 7, 3), link(20, 5, 2), link(10, 6, 4)];
    const oldest = { ...firstPage, tripOrder: 'oldest' } as const;
    expect(workspaceTripPage(links, links, firstPage).groups[0].visible).toEqual(['10', '20', '80']);
    expect(workspaceTripPage(links, links, oldest).groups[0].visible).toEqual(['30']);
    const second = { ...oldest, page: 2 };
    expect(workspaceTripPage(links, links, second).groups[0]).toMatchObject({
      visible: ['80', '20', '10'],
      runIds: ['80', '20', '10'],
    });
    const filtered = links.filter(({ runId }) => runId !== '10');
    expect(workspaceTripPage(links, filtered, second).groups[0].visible).toEqual(['80', '20']);
  });

  it('поднимает рейс ТС №1 и №2 при добавлении ТС №4 и сохраняет вторую страницу', () => {
    const initial = [link(1, 2), link(2, 2), link(3, 3)];
    expect(workspaceTripPage(initial, initial, firstPage).groups[0].visible).toEqual(['3']);
    const links = [...initial, link(4, 2)];
    expect(workspaceTripPage(links, links, firstPage)).toMatchObject({
      count: 2,
      vehicleCount: 4,
      shipmentCount: 2,
      totalPage: 2,
      groups: [{ visible: ['4', '2', '1'], shipmentCount: 1 }],
    });
    expect(workspaceTripPage(links, links, { ...firstPage, page: 2 }).groups[0].visible).toEqual(['3']);
    expect(workspaceTripPage(links, links, { ...firstPage, tripOrder: 'oldest' }).groups[0].visible).toEqual(['3']);
    expect(workspaceTripPage(links, links, { ...firstPage, tripFilter: 'latest' }).groups[0].visible).toEqual(['4']);
    expect(workspaceTripPage(links, links, { ...firstPage, tripFilter: 'latestTrip' }).groups[0].visible).toEqual([
      '4',
      '2',
      '1',
    ]);
  });

  it('связывает цепочку только через доступные поставки, независимо от фильтра по строкам', () => {
    const links = [link(1, 2), link(2, 2), link(2, 3), link(3, 3), link(3, 3)];
    const all = workspaceTripPage(links, links, firstPage);
    expect(all).toMatchObject({
      count: 1,
      tripCount: 1,
      vehicleCount: 3,
      shipmentCount: 2,
      groups: [{ visible: ['3', '2', '1'], shipmentCount: 2 }],
    });
    const ends = [links[0], links[3]];
    expect(workspaceTripPage(links, ends, firstPage).groups[0].visible).toEqual(['3', '1']);
    expect(workspaceTripPage(ends, ends, firstPage).tripCount).toBe(2);
  });

  it('не создаёт рейс для ТС без поставки и не подменяет последнее ТС предыдущим', () => {
    const links = [link(1, 4, 50), link(2, null, 60)];
    expect(workspaceTripPage(links, links, firstPage)).toMatchObject({
      count: 2,
      tripCount: 1,
      groups: [{ visible: ['2'], shipmentCount: 0 }],
    });
    expect(workspaceTripPage(links, links, { ...firstPage, tripFilter: 'latestTrip' }).count).toBe(0);
    expect(workspaceTripPage(links, links, { ...firstPage, tripFilter: 'single' }).groups[0].visible).toEqual(['1']);
    expect(workspaceTripPage(links, links, { ...firstPage, tripFilter: 'multi' }).count).toBe(0);
  });

  it('использует время создания, при равенстве сравнивает полные ключи ТС без округления', () => {
    const links = [
      link(4, 4, 1),
      { ...link(1, 2, 5), runId: '989999999999999999' },
      { ...link(2, 2, 5), runId: '990000000000000000' },
    ];
    expect(workspaceTripPage(links, links, firstPage).groups[0].visible).toEqual([
      '990000000000000000',
      '989999999999999999',
    ]);
  });
});

it('запрашивает весь доступный процесс вне текущей страницы и не проходит через скрытые ТС', () => {
  const edges = [
    { runId: '2', sourceId: '1', reexport: true },
    { runId: '3', sourceId: '2', reexport: false },
  ];
  const links = [link(1, 2), link(2, 8), link(3, null), link(4, 9)];
  const query = { ...firstPage, processRunId: '1' };
  expect(workspaceTripPage(links, links, query, edges).groups).toMatchObject([
    { visible: ['3', '2', '1'], shipmentCount: 2 },
  ]);
  const scoped = links.filter((row) => row.runId !== '2');
  expect(workspaceTripPage(scoped, scoped, query, edges).groups[0].visible).toEqual(['1']);
  expect(workspaceTripPage(scoped, scoped, { ...query, processRunId: '2' }, edges).count).toBe(0);
});
