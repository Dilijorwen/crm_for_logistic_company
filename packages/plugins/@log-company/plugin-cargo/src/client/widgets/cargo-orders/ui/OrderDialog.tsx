/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React from 'react';
import { Modal } from 'antd';
import type { Identifier } from '../../../entities/cargo';
import { OrderEditor } from './OrderEditor';
import { SavedOrder } from './SavedOrder';

export interface OrderSelection {
  id?: Identifier;
  shipmentId?: Identifier;
  cardNumber?: number;
}

export function OrderDialog({
  editor,
  onSaved,
  onClose,
}: {
  editor: OrderSelection;
  onSaved(id: Identifier): void;
  onClose(): void;
}) {
  const title =
    editor.id != null
      ? 'Заказ КГ-' + editor.id
      : 'Новый заказ карго' + (editor.cardNumber != null ? ' · Карточка №' + editor.cardNumber : '');
  return (
    <Modal open onCancel={onClose} title={title} width="min(1200px, 96vw)" footer={null} maskClosable={false}>
      {editor.id != null ? (
        <SavedOrder key={String(editor.id)} id={editor.id} inModal onSaved={onSaved} onClose={onClose} />
      ) : (
        <OrderEditor shipmentId={editor.shipmentId} onSaved={onSaved} onClose={onClose} />
      )}
    </Modal>
  );
}
