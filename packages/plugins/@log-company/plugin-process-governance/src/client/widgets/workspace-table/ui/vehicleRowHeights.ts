/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

interface VehicleRows {
  cell: HTMLTableCellElement;
  rows: HTMLTableRowElement[];
}

function vehicleRows(container: HTMLElement) {
  const groups: VehicleRows[] = [];
  for (const cell of container.querySelectorAll<HTMLTableCellElement>('td.lc-workspace-vehicle[rowspan]')) {
    if (cell.rowSpan < 2) continue;
    const rows: HTMLTableRowElement[] = [];
    let row: Element | null = cell.parentElement;
    while (row instanceof HTMLTableRowElement && rows.length < cell.rowSpan) {
      rows.push(row);
      row = row.nextElementSibling;
    }
    if (rows.length === cell.rowSpan) groups.push({ cell, rows });
  }
  return groups;
}

function setHeight({ rows }: VehicleRows, height: number) {
  for (const row of rows) row.style.height = height ? height + 'px' : '';
}

function equalize(groups: VehicleRows[]) {
  // Clear the previous minimum so that a shorter value or a wider column can shrink the group.
  for (const group of groups) setHeight(group, 0);
  const shares = groups.map(({ cell, rows }) => Math.ceil(cell.getBoundingClientRect().height / rows.length));
  groups.forEach((group, index) => setHeight(group, shares[index]));

  // Table row height is a minimum. A wrapped value or an editor may require more than its share.
  const heights = groups.map(({ rows }) =>
    Math.ceil(Math.max(...rows.map((row) => row.getBoundingClientRect().height))),
  );
  groups.forEach((group, index) => {
    if (heights[index] > shares[index]) setHeight(group, heights[index]);
  });
}

export function observeVehicleRowHeights(container: HTMLElement) {
  let groups: VehicleRows[] = [];
  let frame = 0;
  const resize =
    typeof ResizeObserver === 'undefined'
      ? undefined
      : new ResizeObserver(() => {
          if (frame) return;
          frame = requestAnimationFrame(() => {
            frame = 0;
            equalize(groups);
          });
        });
  function bind() {
    resize?.disconnect();
    for (const group of groups) setHeight(group, 0);
    groups = vehicleRows(container);
    equalize(groups);
    if (!groups.length || !resize) return;
    // A wider column can unwrap text while the old row minimum still holds.
    for (const column of container.querySelectorAll('thead th')) resize.observe(column);
    for (const { cell, rows } of groups) {
      if (cell.firstElementChild) resize.observe(cell.firstElementChild);
      for (const row of rows) resize.observe(row);
    }
  }
  // Native table updates (including quick edits) can replace rows without rendering the projection.
  const changes = new MutationObserver(bind);
  changes.observe(container, {
    childList: true,
    characterData: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['rowspan'],
  });
  bind();
  return () => {
    changes.disconnect();
    resize?.disconnect();
    if (frame) cancelAnimationFrame(frame);
    for (const group of groups) setHeight(group, 0);
  };
}
