/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { Plugin } from '@nocobase/client';
import { TelegramMenu } from '../features/telegram';

export default class PluginTelegramClient extends Plugin {
  async load(): Promise<void> {
    this.app.addUserCenterSettingsItem({ name: 'logCompanyTelegram', Component: TelegramMenu, sort: 151 });
  }
}
