/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { get } from 'lodash';
import type { ClientDirectoryModel } from './russianClientsTable';
import { clientDirectories } from './directoryProcessColumn';

export const clientProfiles = [
  {
    ...clientDirectories[0],
    namePopup: 'b9e7ada06b6',
    editPopup: '56ddbb8782f',
    editGrid: '63a5f610a15',
    editForm: '8df38fe5211',
    details: '96497e914f0',
  },
  {
    ...clientDirectories[1],
    namePopup: 'lccargoclientsnamevalue',
    editPopup: 'lccargoclientsedit',
    editGrid: 'lccargoclientseditformgrid',
    editForm: 'lccargoclientseditform',
    details: 'lccargoclientsdetails',
  },
] as const;
export type ClientProfile = (typeof clientProfiles)[number];

export function processPreview(profile: ClientProfile) {
  return {
    uid: profile.editGrid + 'preview',
    use: 'ClientProcessPreviewModel',
    props: { orders: profile.fieldPath === 'cargo_orders' },
  };
}

export const profileDisplay = 'ClientProfileValueModel';
export const profileDisplaySettings = { showLabel: { showLabel: false }, model: { use: profileDisplay } };

export function profileGrid(items: ClientDirectoryModel[], processes: string) {
  const field = (path: string) =>
    items.find((item) => get(item, 'stepParams.fieldSettings.init.fieldPath') === path)?.uid;
  function row(id: string, values: (string | undefined)[], widths: number[]) {
    const cells = values.flatMap((uid, index) => (uid ? [{ id: id + ':cell:' + index, items: [uid] }] : []));
    return cells.length ? [{ id, cells, sizes: cells.length === 1 ? [24] : widths }] : [];
  }
  const rows = [
    ...row('identity', [field('name'), field('is_active')], [18, 6]),
    ...row('contacts', [field('contact_info'), field('comment')], [9, 15]),
  ];
  const placed = new Set(rows.flatMap((item) => item.cells.flatMap((cell) => cell.items)));
  for (const item of items) {
    if (item.uid !== processes && !placed.has(item.uid)) rows.push(...row(item.uid, [item.uid], [24]));
  }
  rows.push(...row('processes', [processes], [24]));
  return { gridSettings: { grid: { layout: { version: 2, rows } } } };
}
