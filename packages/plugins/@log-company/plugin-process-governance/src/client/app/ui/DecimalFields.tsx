/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React from 'react';
import { DisplayNumberFieldModel, NumberFieldModel } from '@nocobase/client';
import { DecimalInput, formatDecimal } from '../../shared/ui';

function decimalPrecision(collection?: string, name?: string) {
  if (!name) return;
  if (collection === 'cargo_orders') {
    if (name === 'china_purchase_rate') return 3;
    if (['billed_rub', 'billed_usd', 'china_payment', 'russia_costs'].includes(name)) return 2;
  }
  if (
    (collection === 'shipments' || collection === 'logistics_work_items') &&
    ['invoice_value', 'customs_payments_amount', 'eco_fee', 'ktc_amount', 'ntm_honest_sign_sum'].includes(name)
  )
    return 2;
}

export class ProcessNumberField extends NumberFieldModel {
  render() {
    const field = this.context.collectionField;
    const precision = decimalPrecision(field?.collection?.name, field?.name);
    if (!precision) return super.render();
    const { value, onChange, onBlur, onFocus, id, disabled, readOnly, placeholder, autoFocus, onPressEnter } =
      this.props;
    return (
      <DecimalInput
        {...{
          value,
          onChange,
          onBlur,
          onFocus,
          id,
          disabled,
          readOnly,
          placeholder,
          autoFocus,
          onPressEnter,
          precision,
        }}
      />
    );
  }
}

export class ProcessDisplayNumberField extends DisplayNumberFieldModel {
  renderComponent(value: string | number | null) {
    const field = this.context.collectionField;
    const precision = decimalPrecision(field?.collection?.name, field?.name);
    if (!precision || this.props.unitConversion || this.props.formatStyle === 'scientifix')
      return super.renderComponent(value);
    return (
      <span>
        {this.props.addonBefore}
        {formatDecimal(value, precision)}
        {this.props.addonAfter}
      </span>
    );
  }
}
