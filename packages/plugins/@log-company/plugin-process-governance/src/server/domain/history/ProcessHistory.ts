/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

export type ProcessHistoryEventType = 'created' | 'field_changed' | 'parent_added' | 'parent_removed';

export interface ProcessHistoryEntry {
  processId: string;
  eventType: ProcessHistoryEventType;
  fieldName?: string | null;
  fieldLabel?: string | null;
  oldValue?: string | null;
  newValue?: string | null;
}

export function formatPlainHistoryValue(value: unknown): string {
  if (value == null) return '';
  if (typeof value === 'boolean') return value ? 'Да' : 'Нет';
  return value instanceof Date ? value.toISOString() : String(value);
}
