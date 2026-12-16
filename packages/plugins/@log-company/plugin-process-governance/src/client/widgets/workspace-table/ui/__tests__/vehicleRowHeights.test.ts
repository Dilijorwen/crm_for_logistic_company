/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { observeVehicleRowHeights } from '../vehicleRowHeights';

function tableFixture() {
  const table = document.createElement('table');
  const body = table.createTBody();
  const trip = document.createElement('td');
  trip.className = 'lc-workspace-trip';
  function vehicle(height: number, natural: number[]) {
    const rows = natural.map((_, index) => {
      const row = body.insertRow();
      row.insertCell().textContent = 'Карточка ' + index;
      vi.spyOn(row, 'getBoundingClientRect').mockImplementation(
        () => new DOMRect(0, 0, 320, Math.max(natural[index], parseFloat(row.style.height) || 0)),
      );
      return row;
    });
    const cell = rows[0].insertCell(0);
    cell.className = 'lc-workspace-vehicle';
    cell.rowSpan = rows.length;
    cell.append(document.createElement('div'));
    vi.spyOn(cell, 'getBoundingClientRect').mockImplementation(
      () =>
        new DOMRect(
          0,
          0,
          320,
          Math.max(
            height,
            natural.reduce((total, value) => total + value, 0),
          ),
        ),
    );
    if (!trip.parentElement) rows[0].prepend(trip);
    trip.rowSpan = body.rows.length;
    return { cell, rows, heights: () => rows.map((row) => row.getBoundingClientRect().height) };
  }
  return { table, trip, vehicle };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('высота строк карточек ДТ', () => {
  it('делит место внутри каждого ТС и даёт всему процессу вырасти при пяти карточках', () => {
    const { table, trip, vehicle } = tableFixture();
    const two = vehicle(190, [40, 40]);
    const five = vehicle(190, [44, 40, 40, 40, 40]);
    const single = vehicle(190, [40]);
    const stop = observeVehicleRowHeights(table);
    try {
      expect(two.heights()).toEqual([95, 95]);
      expect(five.heights()).toEqual([44, 44, 44, 44, 44]);
      expect(single.rows[0].style.height).toBe('');
      expect(trip.rowSpan).toBe(8);
      expect(trip.style.height).toBe('');
    } finally {
      stop();
    }
    expect(two.rows[0].style.height).toBe('');
  });

  it('расширяет процесс при добавлении трёх карточек в первое ТС, сохраняя высоту соседнего ТС', async () => {
    const { table, trip, vehicle } = tableFixture();
    const first = vehicle(190, [44, 44]);
    const second = vehicle(190, [40, 40]);
    const stop = observeVehicleRowHeights(table);
    const processHeight = () =>
      Array.from(table.rows).reduce((sum, row) => sum + row.getBoundingClientRect().height, 0);
    try {
      expect(processHeight()).toBe(380);
      const added = Array.from({ length: 3 }, () => {
        const row = document.createElement('tr');
        row.insertCell();
        vi.spyOn(row, 'getBoundingClientRect').mockImplementation(
          () => new DOMRect(0, 0, 320, Math.max(44, parseFloat(row.style.height) || 0)),
        );
        return row;
      });
      first.rows[1].after(...added);
      first.cell.rowSpan = 5;
      trip.rowSpan = 7;
      await Promise.resolve();
      expect(processHeight()).toBe(410);
      expect([...first.rows, ...added].map((row) => row.getBoundingClientRect().height)).toEqual([44, 44, 44, 44, 44]);
      expect(second.heights()).toEqual([95, 95]);

      added.forEach((row) => row.remove());
      first.cell.rowSpan = 2;
      trip.rowSpan = 4;
      await Promise.resolve();
      expect(processHeight()).toBe(380);
      expect(first.heights()).toEqual([95, 95]);
    } finally {
      stop();
    }
  });

  it('пересчитывает строки после переноса текста, сворачивания и обновления таблицы', async () => {
    const { table, vehicle } = tableFixture();
    const content = [40, 40, 40, 40, 40];
    const five = vehicle(190, content);
    const stop = observeVehicleRowHeights(table);
    try {
      content[2] = 72;
      five.rows[2].cells[0].textContent = 'Длинный текст';
      await Promise.resolve();
      expect(five.heights()).toEqual([72, 72, 72, 72, 72]);
      content[2] = 40;
      five.rows[2].cells[0].textContent = 'Текст';
      await Promise.resolve();
      expect(five.heights()).toEqual([40, 40, 40, 40, 40]);
      five.cell.rowSpan = 1;
      five.rows.slice(1).forEach((row) => row.remove());
      await Promise.resolve();
      expect(five.rows[0].style.height).toBe('');
      const next = vehicle(191, [40, 40]);
      await Promise.resolve();
      expect(next.heights()).toEqual([96, 96]);
    } finally {
      stop();
    }
  });
});
