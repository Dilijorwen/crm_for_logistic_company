/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { Migration } from '@nocobase/server';

interface ThemeConfig {
  algorithm?: string | string[];
  token?: Record<string, unknown>;
}

export function withHintColor(config: ThemeConfig) {
  const dark = [config.algorithm].flat().includes('darkAlgorithm');
  const colorTextPlaceholder = dark ? 'rgba(255,255,255,0.40)' : 'rgba(0,0,0,0.38)';
  return { ...config, token: { ...config.token, colorTextPlaceholder } };
}

export default class extends Migration {
  on = 'afterLoad';

  async up() {
    if (!this.db.getCollection('themeConfig')) return;
    await this.db.sequelize.transaction(async (transaction) => {
      const themes = await this.db.getRepository('themeConfig').find({ transaction });
      for (const theme of themes) {
        const config: ThemeConfig = theme.get('config') ?? {};
        if (config.token?.colorTextPlaceholder != null) continue;
        await theme.update({ config: withHintColor(config) }, { transaction });
      }
    });
  }
}
