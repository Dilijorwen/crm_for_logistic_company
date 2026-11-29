/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

export const COPY_CELL = 'lc-permit-copy-cell';
export const COPY_ROW = 'lc-permit-copy-row';

type Point = { row: number; column: number; kind: 'cell' | 'column' | 'row' };

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replace(/\r\n?|\n/g, '<br>');
}

export function formatPermitTableClipboard(values: string[][]): { plain: string; html: string } {
  const quote = (value: string) => (/[\t\r\n"]/.test(value) ? '"' + value.replaceAll('"', '""') + '"' : value);
  return {
    plain: values.map((row) => row.map(quote).join('\t')).join('\r\n'),
    html:
      '<table>' +
      values
        .map((row) => '<tr>' + row.map((value) => '<td>' + escapeHtml(value) + '</td>').join('') + '</tr>')
        .join('') +
      '</table>',
  };
}

export function attachPermitTableClipboard(root: HTMLElement, feedback: (message: string) => void): () => void {
  const rowSelector = 'tbody > tr[data-row-key]';
  const cellSelector = 'td.' + COPY_CELL + ', th.' + COPY_CELL;
  let selection: HTMLTableCellElement[][] = [];
  let gesture: { pointerId: number; start: Point; last: Point; moved: boolean } | undefined;
  let consumeClick = false;
  let clickTimer: ReturnType<typeof setTimeout> | undefined;

  const cellsOf = (row: HTMLTableRowElement) =>
    Array.from(row.cells).filter((cell) => cell.classList.contains(COPY_CELL));
  const dataRows = () =>
    Array.from(root.querySelectorAll<HTMLTableRowElement>(rowSelector)).filter((row) => cellsOf(row).length);

  function locate(target: EventTarget | null): Point | undefined {
    if (!(target instanceof Element) || !root.contains(target)) return;
    const cell = target.closest<HTMLTableCellElement>(cellSelector + ', td.' + COPY_ROW);
    const row = cell?.parentElement;
    if (!cell || !(row instanceof HTMLTableRowElement)) return;
    if (cell.tagName === 'TH') return { row: 0, column: cellsOf(row).indexOf(cell), kind: 'column' };
    const rowIndex = dataRows().indexOf(row);
    if (rowIndex < 0) return;
    if (cell.classList.contains(COPY_ROW)) return { row: rowIndex, column: 0, kind: 'row' };
    return { row: rowIndex, column: cellsOf(row).indexOf(cell), kind: 'cell' };
  }

  function clear(): void {
    for (const cell of selection.flat()) cell.removeAttribute('data-permit-selected');
    selection = [];
  }

  function select(start: Point, end: Point): void {
    clear();
    const rows = dataRows();
    const top = start.kind === 'column' ? 0 : Math.min(start.row, end.row);
    const afterBottom = start.kind === 'column' ? rows.length : Math.max(start.row, end.row) + 1;
    const left = start.kind === 'row' ? 0 : Math.min(start.column, end.column);
    const afterRight = start.kind === 'row' ? undefined : Math.max(start.column, end.column) + 1;

    selection = rows.slice(top, afterBottom).map((row) => cellsOf(row).slice(left, afterRight));
    for (const [rowIndex, row] of selection.entries()) {
      for (const [columnIndex, cell] of row.entries()) {
        const edges = [
          rowIndex === 0 ? 'top' : '',
          rowIndex === selection.length - 1 ? 'bottom' : '',
          columnIndex === 0 ? 'left' : '',
          columnIndex === row.length - 1 ? 'right' : '',
        ];
        cell.dataset.permitSelected = edges.filter(Boolean).join(' ');
      }
    }
  }

  function payload() {
    return formatPermitTableClipboard(selection.map((row) => row.map((cell) => cell.textContent?.trim() ?? '')));
  }

  function reportCopied(): void {
    feedback('Скопировано · ' + selection.length + ' × ' + selection[0].length);
  }

  function onCopy(event: ClipboardEvent): void {
    if (!selection[0]?.length || !event.clipboardData || !root.contains(document.activeElement)) return;
    const { plain, html } = payload();
    event.clipboardData.setData('text/plain', plain);
    event.clipboardData.setData('text/html', html);
    event.preventDefault();
    reportCopied();
  }

  async function copy(): Promise<void> {
    if (!selection[0]?.length) return;
    const current = selection;
    const { plain, html } = payload();
    try {
      if (navigator.clipboard?.write && typeof ClipboardItem !== 'undefined') {
        await navigator.clipboard.write([
          new ClipboardItem({
            'text/plain': new Blob([plain], { type: 'text/plain' }),
            'text/html': new Blob([html], { type: 'text/html' }),
          }),
        ]);
        if (selection === current) reportCopied();
        return;
      }
    } catch {
      if (selection !== current) return;
    }
    if (!document.execCommand('copy')) feedback('Выделено · для копирования нажмите ⌘C или Ctrl+C');
  }

  function onPointerDown(event: PointerEvent): void {
    if (event.button !== 0 || event.pointerType === 'touch' || !(event.target instanceof Element)) return;
    if (event.target.closest('input, textarea, select, [contenteditable="true"], .edit-icon, .ant-table-column-sorter'))
      return;
    const start = locate(event.target);
    if (!start) return;
    gesture = { pointerId: event.pointerId, start, last: start, moved: false };
  }

  function onPointerMove(event: PointerEvent): void {
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    const end = locate(event.target);
    if (!end || end.kind !== gesture.start.kind) return;
    if (end.row === gesture.last.row && end.column === gesture.last.column) return;
    gesture.last = end;
    gesture.moved = true;
    select(gesture.start, end);
  }

  function onPointerUp(event: PointerEvent): void {
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    const { start, moved } = gesture;
    gesture = undefined;
    if (!moved && start.kind === 'cell') {
      clear();
      feedback('');
      return;
    }
    if (!moved) select(start, start);
    root.focus({ preventScroll: true });
    consumeClick = true;
    clickTimer = setTimeout(() => {
      consumeClick = false;
    }, 0);
    copy();
  }

  function onClick(event: MouseEvent): void {
    if (consumeClick) {
      event.preventDefault();
      event.stopPropagation();
    } else if (event.detail === 0) {
      const point = locate(event.target);
      if (point?.kind === 'row') {
        select(point, point);
        copy();
      }
    }
  }

  function onDragStart(event: DragEvent): void {
    if (locate(event.target)) event.preventDefault();
  }

  function onCancel(): void {
    gesture = undefined;
  }

  function onKeyDown(event: KeyboardEvent): void {
    if (event.key !== 'Escape' || !selection.length) return;
    clear();
    feedback('');
  }

  root.addEventListener('pointerdown', onPointerDown);
  root.addEventListener('click', onClick, true);
  root.addEventListener('keydown', onKeyDown);
  root.addEventListener('dragstart', onDragStart);
  document.addEventListener('pointermove', onPointerMove);
  document.addEventListener('pointerup', onPointerUp);
  document.addEventListener('pointercancel', onCancel);
  document.addEventListener('copy', onCopy);
  return () => {
    clear();
    clearTimeout(clickTimer);
    root.removeEventListener('pointerdown', onPointerDown);
    root.removeEventListener('click', onClick, true);
    root.removeEventListener('keydown', onKeyDown);
    root.removeEventListener('dragstart', onDragStart);
    document.removeEventListener('pointermove', onPointerMove);
    document.removeEventListener('pointerup', onPointerUp);
    document.removeEventListener('pointercancel', onCancel);
    document.removeEventListener('copy', onCopy);
  };
}
