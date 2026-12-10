/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React, { useState } from 'react';
import { BlockModel } from '@nocobase/client';
import { Alert, App } from 'antd';
import type { Identifier } from '../../../entities/cargo';
import { OrderEditor } from './OrderEditor';
import { SavedOrder } from './SavedOrder';

function PopupOrder({ model, initialId }: { model: CargoOrderEditorBlockModel; initialId?: Identifier }) {
  const { message } = App.useApp();
  const [id, setId] = useState(initialId);
  function onSaved(savedId: Identifier) {
    model.context.engine.markDataSourceDirty('main', 'cargo_orders');
    if (id == null) {
      setId(savedId);
      message.success('Заказ создан');
    } else {
      message.success('Заказ сохранён');
      model.context.view.close();
    }
  }
  return id == null ? (
    <OrderEditor onSaved={onSaved} />
  ) : (
    <SavedOrder key={id} id={id} onSaved={onSaved} onClose={() => model.context.view.close()} />
  );
}

export class CargoOrderEditorBlockModel extends BlockModel {
  renderComponent() {
    if (this.props.create) return <PopupOrder key="new" model={this} />;
    const id: unknown = this.context.view?.inputArgs?.filterByTk;
    if (typeof id !== 'string' && typeof id !== 'number') {
      return <Alert type="error" message="Не удалось определить номер заказа" />;
    }
    return <PopupOrder key={id} model={this} initialId={id} />;
  }
}
CargoOrderEditorBlockModel.define({ label: 'Карточка заказа карго', hide: () => true });
