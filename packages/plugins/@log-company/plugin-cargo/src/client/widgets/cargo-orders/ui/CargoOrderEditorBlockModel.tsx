/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React, { useLayoutEffect, useRef, useState } from 'react';
import { BlockModel } from '@nocobase/client';
import { App } from 'antd';
import type { Identifier } from '../../../entities/cargo';
import { OrderEditor } from './OrderEditor';
import { OrderLoadError } from './OrderElements';
import { SavedOrder } from './SavedOrder';

function PopupOrder({ model, initialId }: { model: CargoOrderEditorBlockModel; initialId?: Identifier }) {
  const { message } = App.useApp();
  const [id, setId] = useState(initialId);
  const active = useRef(true);
  useLayoutEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  function onSaved(savedId: Identifier) {
    model.context.engine.markDataSourceDirty('main', 'cargo_orders');
    if (!active.current) return;
    if (id == null) {
      setId(savedId);
      message.success('Заказ создан');
    } else {
      message.success('Заказ сохранён');
      model.context.view.close();
    }
  }
  // ChildPageModel provides the back action in embedded views.
  const onClose = model.context.view.type === 'embed' ? undefined : () => model.context.view.close();
  return id == null ? (
    <OrderEditor fromRegistry onSaved={onSaved} onClose={onClose} />
  ) : (
    <SavedOrder fromRegistry key={id} id={id} onSaved={onSaved} onClose={onClose} />
  );
}

export class CargoOrderEditorBlockModel extends BlockModel {
  render() {
    return this.context.flowSettingsEnabled ? super.render() : this.renderComponent();
  }

  renderComponent() {
    if (this.props.create) return <PopupOrder key="new" model={this} />;
    const id: unknown = this.context.view?.inputArgs?.filterByTk;
    if (typeof id !== 'string' && typeof id !== 'number') {
      const onClose = this.context.view?.close ? () => this.context.view.close() : undefined;
      return <OrderLoadError message="Не удалось определить номер заказа" onClose={onClose} />;
    }
    return <PopupOrder key={id} model={this} initialId={id} />;
  }
}
CargoOrderEditorBlockModel.define({ label: 'Карточка заказа карго', hide: () => true });
