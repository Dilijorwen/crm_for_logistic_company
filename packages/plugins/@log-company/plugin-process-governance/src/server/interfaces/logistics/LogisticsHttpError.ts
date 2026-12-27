/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { LogisticsError } from '../../domain/logistics/LogisticsError';
import { httpError } from '../actionValues';

export function logisticsErrorStatus(error: LogisticsError): number {
  if (error.code === 'SHIPMENT_LINKED_TO_RUNS' || error.code === 'SHIPMENT_USES_CONTRACT') {
    return 409;
  }
  if (
    error.code === 'INVALID_REGISTRATION_NUMBER' ||
    error.code === 'INVALID_SHIPMENT_DECIMAL' ||
    error.code === 'INVALID_TRANSPORT_TYPE'
  ) {
    return 422;
  }
  return 400;
}

export function asLogisticsHttpError(error: LogisticsError): Error {
  return httpError(logisticsErrorStatus(error), error.message);
}

export function runShipmentConflict(): Error {
  return httpError(409, 'Связи ТС с карточками ДТ изменились. Обновите данные и повторите сохранение.');
}
