/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Field } from '@nocobase/database';
import type { TrackedField } from '../../../application/ports/TrackedField';

export function trackedField(field: Field, label?: string): TrackedField {
  const { options } = field;
  const enumOptions = Array.isArray(options.uiSchema?.enum)
    ? options.uiSchema.enum.map((item: { value?: unknown; label?: unknown }) => ({
        value: item.value,
        label: String(item.label ?? item.value ?? ''),
      }))
    : undefined;
  return {
    name: options.name,
    label: label || options.uiSchema?.title || options.name,
    storageKey: field.type === 'belongsTo' ? options.foreignKey : options.name,
    kind: field.type === 'belongsTo' ? 'belongsTo' : 'scalar',
    targetCollection: options.target,
    targetKey: options.targetKey || 'id',
    enumOptions,
  };
}
