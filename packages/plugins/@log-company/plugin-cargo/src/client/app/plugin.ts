/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { Plugin } from '@nocobase/client';
import {
  CargoOrderEditorBlockModel,
  CargoOrdersBlockModel,
  CargoRegistryBlockModel,
  CargoPaymentTotalFieldModel,
  CargoShipmentOrders,
  CargoWorkspace,
  ClientProcessLinksFieldModel,
  ClientProcessPreviewModel,
  ClientProfileValueModel,
} from '../widgets/cargo-orders';

export default class PluginCargoClient extends Plugin {
  async afterAdd() {
    this.flowEngine.registerModels({
      CargoOrdersBlockModel,
      CargoRegistryBlockModel,
      CargoOrderEditorBlockModel,
      CargoPaymentTotalFieldModel,
      ClientProcessLinksFieldModel,
      ClientProcessPreviewModel,
      ClientProfileValueModel,
    });
    this.app.addComponents({ CargoShipmentOrders, CargoWorkspace });
  }
}
