/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { TableColumnProps } from 'antd';
import { fixedGroup } from '../../../../shared/contracts';
import type { FixedGroup, TablePersonalization } from '../../../../shared/contracts';
import { moveDraftColumn, normalizeDraft } from '../lib/columnLayout';
import type { PersonalizedTableBlockModel } from './PersonalizedTableBlockModel';

// Header props are rebuilt when a resize finishes. Keep the gesture on the table until its layout changes.
export function createColumnDrag(model: PersonalizedTableBlockModel) {
  let source: { uid: string; group: FixedGroup; index: number; revision: string } | undefined;
  let clearMarker: (() => void) | undefined;

  function isCurrent() {
    const controller = model.personalization;
    const state = controller.state;
    return (
      state.data &&
      !state.isLoading &&
      !state.isSaving &&
      !model.context.flowSettingsEnabled &&
      controller.matches(model.getPersonalizationIdentity(), model.getPersonalizationOwner())
    );
  }

  function finish() {
    clearMarker?.();
    source = undefined;
  }

  return function withDrag(
    data: TablePersonalization,
    uid: string,
    props: TableColumnProps,
    index: number,
  ): TableColumnProps {
    if (props.hidden) return props;
    const controller = model.personalization;
    const group = fixedGroup(props.fixed);
    function dragSource() {
      if (!source || source.uid === uid || source.group !== group || source.revision !== controller.layoutRevision)
        return;
      if (isCurrent()) return source;
    }

    return {
      ...props,
      onHeaderCell(column, columnIndex) {
        const native = props.onHeaderCell?.(column, columnIndex) || {};
        if (
          native.draggable !== undefined ||
          native.onDragStart ||
          native.onDragOver ||
          native.onDragLeave ||
          native.onDragEnd ||
          native.onDrop
        )
          return native;
        return {
          ...native,
          draggable: true,
          style: { cursor: 'grab', ...native.style },
          onDragStart(event) {
            if (event.target !== event.currentTarget || controller.state.data !== data || !isCurrent())
              return event.preventDefault();
            source = { uid, group, index, revision: controller.layoutRevision };
            event.dataTransfer.effectAllowed = 'move';
            event.dataTransfer.setData('application/x-log-company-column', uid);
            event.stopPropagation();
          },
          onDragOver(event) {
            const active = dragSource();
            if (!active) return;
            event.preventDefault();
            event.stopPropagation();
            event.dataTransfer.dropEffect = 'move';
            const style = event.currentTarget.style;
            clearMarker?.();
            const original = style.boxShadow;
            style.boxShadow = `inset ${active.index < index ? -3 : 3}px 0 ${model.context.themeToken.colorPrimary}`;
            clearMarker = () => {
              style.boxShadow = original;
              clearMarker = undefined;
            };
          },
          onDragLeave(event) {
            if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
            clearMarker?.();
          },
          onDragEnd: finish,
          async onDrop(event) {
            const active = dragSource();
            if (!active) return;
            event.preventDefault();
            event.stopPropagation();
            finish();
            const columns = model.getPersonalizableColumns();
            const draft = normalizeDraft(controller.state.data?.settings ?? null, columns);
            const next = moveDraftColumn(draft, columns, active.uid, uid);
            if (next === draft) return;
            const identity = model.getPersonalizationIdentity();
            const owner = model.getPersonalizationOwner();
            if (!(await controller.save(next)) && controller.matches(identity, owner)) {
              model.context.message?.error('Не удалось сохранить порядок колонок. Повторите перемещение');
            }
          },
        };
      },
    };
  };
}
