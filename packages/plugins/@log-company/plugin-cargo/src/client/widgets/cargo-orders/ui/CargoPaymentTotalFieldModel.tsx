/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React from 'react';
import { FieldModel } from '@nocobase/client';
import { type OrderValues, totalPayments } from '../../../entities/cargo';
import { Rubles } from './OrderElements';

export class CargoPaymentTotalFieldModel extends FieldModel {
  render() {
    const payments: OrderValues['payments'] = this.props.value;
    return <Rubles value={payments?.length ? totalPayments(payments) : null} />;
  }
}
CargoPaymentTotalFieldModel.define({ label: 'Сумма поступлений' });
