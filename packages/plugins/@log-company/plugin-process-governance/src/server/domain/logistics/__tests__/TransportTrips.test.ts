/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { describe, expect, it } from 'vitest';
import { planTripNumbers, transportGroups, assertSeparateReexportCards } from '../TransportTrips';

const link = (runId: string, shipmentId: string) => ({ runId, shipmentId });
const current = new Map([
  ['1', 12],
  ['2', 12],
  ['3', 13],
]);

describe('Постоянные номера рейсов', () => {
  it('добавление ТС не меняет номер рейса и повторная синхронизация не выделяет новый номер', () => {
    const links = [link('1', '2'), link('2', '2'), link('3', '3'), link('4', '2')];
    expect(planTripNumbers(links, current)).toEqual({
      transfers: [],
      removed: [],
      updates: [{ number: 12, runIds: ['4'] }],
    });
    expect(planTripNumbers(links, new Map([...current, ['4', 12]]))).toEqual({
      transfers: [],
      removed: [],
      updates: [],
    });
  });
  it('оставляет ранний номер при объединении даже если у второго рейса больше транспорта', () => {
    const links = [link('1', '2'), link('2', '2'), link('2', '3'), link('3', '3'), link('4', '3')];
    expect(
      planTripNumbers(
        links,
        new Map([
          ['1', 13],
          ['2', 13],
          ['3', 12],
          ['4', 13],
        ]),
      ),
    ).toEqual({ transfers: [{ from: 13, to: 12 }], removed: [], updates: [{ number: 12, runIds: ['1', '2', '4'] }] });
  });
  it('возвращает обсуждение оставшемуся ТС, если последнюю ДТ отвязали', () => {
    expect(planTripNumbers([{ runId: '3', shipmentId: null }], current).transfers).toEqual([{ from: 13, runId: '3' }]);
  });
  it('исключает удаляемые ТС из выбора владельца обсуждения при одновременной отвязке ДТ', () => {
    const links = ['1', '2', '3'].map((runId) => ({ runId, shipmentId: null }));
    expect(planTripNumbers(links, current, [], new Set(['1'])).transfers).toEqual([
      { from: 12, runId: '2' },
      { from: 13, runId: '3' },
    ]);
    expect(planTripNumbers(links, current, [], new Set(['1', '2']))).toEqual(planTripNumbers(links, current));
  });
  it('учитывает только остающиеся ТС при разделе процесса на несколько нумерованных частей', () => {
    const links = [link('1', '2'), link('2', '2'), link('3', '3'), link('4', '3')];
    const previous = new Map(links.map(({ runId }) => [runId, 12]));
    expect(planTripNumbers(links, previous, [], new Set(['1']))).toEqual({
      removed: ['1'],
      updates: [{ number: undefined, runIds: ['2'] }],
      transfers: [],
    });
  });
  it('сохраняет номер за большей частью при разделении и освобождает пустые ТС', () => {
    const links = [link('1', '2'), link('2', '3'), link('4', '3')];
    expect(planTripNumbers(links, new Map([...current, ['4', 12]]))).toEqual({
      transfers: [],
      removed: ['3'],
      updates: [{ number: undefined, runIds: ['1'] }],
    });
    expect(planTripNumbers([link('2', '2')], current)).toEqual({ transfers: [], removed: ['1', '3'], updates: [] });
  });
});

describe('Связи ТС в процессе', () => {
  const links = [link('1', '2'), link('1', '3'), link('2', '8'), link('3', '8'), link('4', '9')];
  const edges = [
    { runId: '2', sourceId: '1', reexport: true },
    { runId: '4', sourceId: '3', reexport: false },
  ];
  it('объединяет по реэкспорту, общей ДТ и явному добавлению без копирования карточек', () => {
    expect(transportGroups(links, edges)).toEqual([
      { runIds: ['1', '2', '3', '4'], shipmentIds: new Set(['2', '3', '8', '9']) },
    ]);
    expect(planTripNumbers(links, current, edges)).toEqual({
      transfers: [{ from: 13, to: 12 }],
      removed: [],
      updates: [{ number: 12, runIds: ['3', '4'] }],
    });
  });
  it('проверяет обе стороны новой связи и учитывает цепочку реэкспорта', () => {
    const chain = [...edges, { runId: '4', sourceId: '2', reexport: true }];
    const conflict = [...links, link('4', '3')];
    for (const change of [{ runId: '4', shipmentId: '3' }, { runId: '1', shipmentId: '3' }, chain[2], chain[0]]) {
      expect(() => assertSeparateReexportCards(conflict, chain, [change])).toThrow('новую карточку ДТ');
    }
    expect(() => assertSeparateReexportCards(links, edges, [{ runId: '3', shipmentId: '8' }])).not.toThrow();
  });
});
