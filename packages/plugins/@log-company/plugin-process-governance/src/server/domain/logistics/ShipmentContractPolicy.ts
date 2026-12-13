/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { LogisticsError } from './LogisticsError';

export function assertContractLinkRemovable(inUse: boolean): void {
  if (inUse) {
    throw new LogisticsError(
      'SHIPMENT_USES_CONTRACT',
      'Контракт этой компании используется в поставках. Сначала измените контракт в связанных поставках.',
    );
  }
}

export function assertShipmentContractBelongsToCompany(isLinked: boolean): void {
  if (!isLinked) {
    throw new LogisticsError(
      'SHIPMENT_CONTRACT_COMPANY_MISMATCH',
      'Выбранный контракт не привязан к указанной компании.',
    );
  }
}
