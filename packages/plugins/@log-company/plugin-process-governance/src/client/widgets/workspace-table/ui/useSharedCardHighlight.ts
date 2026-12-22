/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { useLayoutEffect, useRef, useState, type HTMLAttributes } from 'react';
import type { WorkspaceRow } from '../../../../shared/workspace';
import { workspaceRecordIds } from '../../../shared/lib';
import { useWorkspaceTable } from '../model/WorkspaceTableContext';

type Selection = { card: string } | { vehicle: string; source: string };

function hoveredCard(target: EventTarget | null) {
  if (!(target instanceof Element)) return;
  const cell = target.closest('td');
  if (!cell || cell.matches('.lc-workspace-vehicle, .lc-workspace-trip')) return;
  return workspaceRecordIds(cell.closest('tr')?.dataset.rowKey)?.shipmentId;
}

// One handler for the native table. Row spans can put the vehicle in a different tr.
export function useSharedCardHighlight(rows: WorkspaceRow[]) {
  const { selectedRunId, selectedView, overviewRequest, selectRun } = useWorkspaceTable();
  const [pinned, setPinned] = useState<Selection>();
  const cargoCard = selectedRunId && selectedView === 'cargo' ? overviewRequest?.target : undefined;
  const selection = cargoCard ? { card: cargoCard } : pinned;
  const rowKeys = rows.map((row) => row.id).join(',');
  const active = useRef<{ hover?: string; focus?: string; current?: string; elements: HTMLElement[] }>({
    elements: [],
  });
  function clear() {
    active.current.elements.forEach((element) => delete element.dataset.lcPeer);
    active.current.elements = [];
    active.current.current = undefined;
  }
  useLayoutEffect(() => {
    setPinned(undefined);
  }, [rowKeys]);
  useLayoutEffect(() => {
    if (selectedRunId) setPinned(undefined);
  }, [selectedRunId]);
  useLayoutEffect(
    () => () => {
      clear();
      active.current.focus = active.current.hover = undefined;
    },
    [rowKeys, pinned, cargoCard],
  );

  function toggleCard(id: string) {
    if (selectedRunId) selectRun();
    setPinned(selection && 'card' in selection && selection.card === id ? undefined : { card: id });
  }
  function toggleReexport(vehicle: string, source: string) {
    if (selectedRunId) selectRun();
    const same = pinned && 'vehicle' in pinned && pinned.vehicle === vehicle && pinned.source === source;
    setPinned(same ? undefined : { vehicle, source });
  }

  function update(container: HTMLElement, key: 'hover' | 'focus', target: EventTarget | null) {
    if (selection) return;
    const state = active.current;
    state[key] = target instanceof Element && container.contains(target) ? hoveredCard(target) ?? undefined : undefined;
    const id = state.hover ?? state.focus;
    if (state.current === id) return;
    clear();
    if (!id) return;
    state.current = id;
    const cards = Array.from(container.querySelectorAll<HTMLElement>('tr[data-row-key$=":' + id + '"]'));
    if (cards.length < 2) return;
    for (const card of cards) {
      const run = workspaceRecordIds(card.dataset.rowKey)?.runId;
      const vehicle = container.querySelector('[data-run-id="' + run + '"]')?.closest('td');
      state.elements.push(card);
      if (vehicle) state.elements.push(vehicle);
    }
    state.elements.forEach((element) => {
      element.dataset.lcPeer = 'true';
    });
  }
  const events: HTMLAttributes<HTMLDivElement> = {
    onMouseOverCapture: (e) => update(e.currentTarget, 'hover', e.target),
    onMouseOutCapture: (e) => update(e.currentTarget, 'hover', e.relatedTarget),
    onFocusCapture: (e) => update(e.currentTarget, 'focus', e.target),
    onBlurCapture: (e) => update(e.currentTarget, 'focus', e.relatedTarget),
    onClick: (e) => {
      if (!(e.target instanceof Element) || !e.currentTarget.contains(e.target) || e.defaultPrevented) return;
      if (e.target.closest('button,a,input,select,textarea,[role="button"],[contenteditable]')) return;
      if (window.getSelection()?.isCollapsed === false) return;
      const card = hoveredCard(e.target);
      if (card) {
        e.target.closest('tr')?.querySelector<HTMLElement>('td[data-lc-card]')?.focus({ preventScroll: true });
        toggleCard(card);
      }
    },
    onKeyDownCapture: (e) => {
      if (e.key === 'Escape') {
        setPinned(undefined);
        if (selectedRunId && e.target instanceof Element && e.target.closest('tbody')) selectRun();
        active.current.hover = active.current.focus = undefined;
        clear();
      }
      if ((e.key === 'Enter' || e.key === ' ') && e.target instanceof HTMLTableCellElement && e.target.dataset.lcCard) {
        e.preventDefault();
        toggleCard(e.target.dataset.lcCard);
      }
    },
  };
  return { events, selection, toggleReexport };
}
