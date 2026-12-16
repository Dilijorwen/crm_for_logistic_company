/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

const plurals = new Intl.PluralRules('ru');

export function vehicleCount(count: number) {
  return count + ' ТС';
}

export function uniqueShipmentCount(count: number) {
  const form = plurals.select(count);
  const title = form === 'one' ? 'карточка ДТ' : form === 'few' ? 'карточки ДТ' : 'карточек ДТ';
  return count + ' ' + title;
}
