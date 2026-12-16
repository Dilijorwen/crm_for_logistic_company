/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { useEffect, useRef, type MutableRefObject } from 'react';

export type FolderGesture = MutableRefObject<{ last: number; distance: number; consumed: boolean } | undefined>;

export function useFolderBack(back?: () => void, sharedGesture?: FolderGesture) {
  const ref = useRef<HTMLDivElement>(null);
  const action = useRef(back);
  const localGesture: FolderGesture = useRef();
  const gesture = sharedGesture ?? localGesture;
  action.current = back;
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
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
      if (!gesture.current || event.timeStamp - gesture.current.last > 220) {
        gesture.current = { last: event.timeStamp, distance: 0, consumed: false };
      }
      const current = gesture.current;
      current.last = event.timeStamp;
      if (event.deltaX >= 0 || -event.deltaX < Math.abs(event.deltaY) * 1.5) return;
      if (event.cancelable) event.preventDefault();
      if (current.consumed) return;
      current.distance += -event.deltaX * (event.deltaMode === 1 ? 16 : 1);
      if (current.distance >= 70) {
        current.consumed = true;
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
      if (delta > 70 && delta > vertical * 1.5) action.current?.();
    }
    node.addEventListener('wheel', wheel, { passive: false });
    node.addEventListener('touchstart', touchStart, { passive: true });
    node.addEventListener('touchend', touchEnd);
    return () => {
      node.removeEventListener('wheel', wheel);
      node.removeEventListener('touchstart', touchStart);
      node.removeEventListener('touchend', touchEnd);
    };
  }, [gesture]);
  return ref;
}
