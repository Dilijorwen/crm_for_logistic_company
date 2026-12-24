/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { useEffect, useRef, type MutableRefObject } from 'react';

const swipeDistance = 70;
const gestureGapMs = 100;
const momentumGuardMs = 120;
const minRenewedDelta = 6;

interface WheelGesture {
  last: number;
  distance: number;
  consumedAt?: number;
  minDelta: number;
}

export type FolderGesture = MutableRefObject<WheelGesture | undefined>;

export function useFolderBack(back?: () => void, sharedGesture?: FolderGesture) {
  const ref = useRef<HTMLDivElement>(null);
  const action = useRef(back);
  const localGesture: FolderGesture = useRef();
  const gesture = sharedGesture ?? localGesture;
  action.current = back;
  const enabled = !!back;
  useEffect(() => {
    const node = ref.current;
    if (!node || !enabled) return;
    let start: { x: number; y: number } | undefined;
    function canGoBack(target: EventTarget | null) {
      if (
        !action.current ||
        !(target instanceof Element) ||
        target.closest('input, textarea, select, [contenteditable=true]')
      )
        return false;
      for (let element: Element | null = target; element && element !== node; element = element.parentElement) {
        if (element.scrollLeft > 0 && element.scrollWidth > element.clientWidth) return false;
      }
      return true;
    }
    function wheel(event: WheelEvent) {
      if (event.ctrlKey || event.shiftKey || event.defaultPrevented || !canGoBack(event.target)) return;
      if (event.deltaX >= 0 || -event.deltaX < Math.abs(event.deltaY) * 1.5) return;
      event.stopPropagation();
      if (event.cancelable) event.preventDefault();
      const step = -event.deltaX * (event.deltaMode === 1 ? 16 : 1);
      const now = event.timeStamp;
      let current = gesture.current;
      // Трекпад может начать следующий свайп до окончания инерции предыдущего.
      const renewed =
        current?.consumedAt !== undefined &&
        now - current.consumedAt >= momentumGuardMs &&
        step >= Math.max(minRenewedDelta, current.minDelta * 2);
      if (!current || now - current.last >= gestureGapMs || renewed) {
        current = { last: now, distance: 0, minDelta: step };
        gesture.current = current;
      }
      current.last = now;
      if (current.consumedAt !== undefined) {
        current.minDelta = Math.min(current.minDelta, step);
        return;
      }
      current.distance += step;
      if (current.distance >= swipeDistance) {
        current.consumedAt = now;
        current.minDelta = step;
        action.current?.();
      }
    }
    function touchStart(event: TouchEvent) {
      const touch = event.touches[0];
      start =
        event.touches.length === 1 && canGoBack(event.target) ? { x: touch.clientX, y: touch.clientY } : undefined;
    }
    function touchEnd(event: TouchEvent) {
      const touch = event.changedTouches[0];
      if (!start || !touch) return;
      const delta = touch.clientX - start.x;
      const vertical = Math.abs(touch.clientY - start.y);
      start = undefined;
      if (delta > swipeDistance && delta > vertical * 1.5) {
        event.stopPropagation();
        action.current?.();
      }
    }
    node.addEventListener('wheel', wheel, { passive: false });
    node.addEventListener('touchstart', touchStart, { passive: true });
    node.addEventListener('touchend', touchEnd);
    return () => {
      node.removeEventListener('wheel', wheel);
      node.removeEventListener('touchstart', touchStart);
      node.removeEventListener('touchend', touchEnd);
    };
  }, [gesture, enabled]);
  return ref;
}
