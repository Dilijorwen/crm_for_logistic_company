/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { CreateFormModel } from '@nocobase/client';
import type { FormInstance } from 'antd';
import { cloneDeep, isEqual } from 'lodash';

type Row = Record<string, unknown> & { id?: string | number };
type Changes = { source?: string; changedValues?: { shipments?: Row[] } };

function shipments(form: FormInstance): Row[] {
  return form.getFieldValue('shipments') ?? [];
}

// One editor owns the pending changes. NocoBase still validates and submits each form with its own ACL.
export class SharedShipmentEdits {
  private readonly pending = new Map<string, Map<string, unknown>>();
  private readonly forms = new Set<FormInstance>();

  bind(form: FormInstance, emitter: CreateFormModel['emitter']) {
    this.forms.add(form);
    const changed = ({ source, changedValues }: Changes) => {
      if (source && source !== 'user') return;
      const changes = changedValues?.shipments;
      if (!Array.isArray(changes)) return;
      const current = shipments(form);
      changes.forEach((fields, index) => {
        const row = current[index];
        // Replacing a whole row is an association change. Only propagate edits to individual fields.
        if (row?.id == null || !fields || fields.id != null) return;
        const id = String(row.id);
        const patch = this.pending.get(id) ?? new Map<string, unknown>();
        for (const field of Object.keys(fields)) {
          if (field.startsWith('_') || field === 'id') continue;
          patch.set(field, cloneDeep(row[field]));
        }
        this.pending.set(id, patch);
        for (const peer of this.forms) if (peer !== form) this.apply(peer, id, patch);
      });
    };
    emitter.on('formValuesChange', changed);
    return () => {
      emitter.off('formValuesChange', changed);
      this.forms.delete(form);
      for (const id of this.pending.keys()) {
        if (![...this.forms].some((peer) => shipments(peer).some((row) => String(row?.id) === id))) {
          this.pending.delete(id);
        }
      }
    };
  }

  restore(form: FormInstance) {
    for (const [id, patch] of this.pending) this.apply(form, id, patch);
  }

  private apply(form: FormInstance, id: string, patch: Map<string, unknown>) {
    const rows = shipments(form);
    const index = rows.findIndex((row) => String(row?.id) === id);
    if (index < 0) return;
    for (const [field, value] of patch) {
      if (!isEqual(rows[index][field], value)) {
        form.setFieldValue(['shipments', index, field], cloneDeep(value));
      }
    }
  }

  saved(row: Row) {
    const patch = this.pending.get(String(row.id));
    if (!patch) return;
    for (const [field, value] of Object.entries(row)) {
      if (isEqual(value, patch.get(field))) patch.delete(field);
    }
    if (!patch.size) this.pending.delete(String(row.id));
  }
}
