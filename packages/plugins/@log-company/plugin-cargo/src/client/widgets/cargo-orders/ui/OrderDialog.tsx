/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React from 'react';
import { Modal, theme } from 'antd';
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
  const { token } = theme.useToken();
  const title =
    editor.id != null
      ? 'Заказ КГ-' + editor.id
      : 'Новый заказ карго' + (editor.cardNumber != null ? ' · Карточка №' + editor.cardNumber : '');
  return (
    <Modal
      open
      onCancel={onClose}
      title={title}
      width={editor.id != null ? 'min(1200px, 96vw)' : 'min(760px, 96vw)'}
      footer={null}
      maskClosable={false}
      closable={false}
      styles={{
        header: { position: 'absolute', clipPath: 'inset(50%)' },
        content: { background: token.colorBgLayout, padding: 0 },
      }}
    >
      {editor.id != null ? (
        <SavedOrder key={String(editor.id)} id={editor.id} dialogTitle={title} onSaved={onSaved} onClose={onClose} />
      ) : (
        <OrderEditor dialogTitle={title} shipmentId={editor.shipmentId} onSaved={onSaved} onClose={onClose} />
      )}
    </Modal>
  );
}
