/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Plugin } from '@nocobase/server';
import { describe, expect, it } from 'vitest';
import { NocoBaseLogisticsRepository } from '../NocoBaseLogisticsRepository';
import { NocoBaseProcessGovernanceRepository } from '../NocoBaseProcessGovernanceRepository';

describe('history field metadata', () => {
  it('keeps relation keys, custom labels and enum values in process and vehicle history', () => {
    const fields = [
      {
        type: 'belongsTo',
        options: {
          name: 'vehicle',
          target: 'vehicles',
          foreignKey: 'vehicle_id',
          uiSchema: { title: 'Автомобиль' },
        },
      },
      { type: 'string', options: { name: 'status', uiSchema: { enum: [{ value: 0 }, { value: 1, label: 'Готов' }] } } },
      { type: 'string', options: { name: 'vehicle_id', isForeignKey: true } },
    ];
    const plugin = { db: { getCollection: () => ({ getFields: () => fields }) } } as unknown as Plugin;
    const run = new NocoBaseLogisticsRepository(plugin).getTrackedFields('run');
    const process = new NocoBaseProcessGovernanceRepository(plugin).getTrackedFields();
    expect(process).toMatchObject([
      {
        kind: 'belongsTo',
        storageKey: 'vehicle_id',
        label: 'Автомобиль',
        targetCollection: 'vehicles',
        targetKey: 'id',
      },
      {
        kind: 'scalar',
        storageKey: 'status',
        label: 'status',
        enumOptions: [
          { value: 0, label: '0' },
          { value: 1, label: 'Готов' },
        ],
      },
    ]);
    expect(run).toEqual([{ ...process[0], label: 'Номер ТС' }, process[1]]);
  });
});
