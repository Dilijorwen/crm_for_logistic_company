/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import path from 'path';
import { Plugin } from '@nocobase/server';
import { installCargoWorkspace } from './infrastructure/metadata/installCargoWorkspace';
import { installCargoConstraints } from './infrastructure/persistence/cargoSchema';
import { registerCargoOrderHooks } from './interfaces/hooks/CargoOrderHooks';
import { registerCargoBinding } from './interfaces/http/registerCargoBinding';
import { registerRussianClientDeleteErrors } from './interfaces/http/registerRussianClientDeleteErrors';

export default class CargoPlugin extends Plugin {
  async load(): Promise<void> {
    await this.importCollections(path.resolve(__dirname, 'collections'));
    this.db.addMigrations({
      namespace: 'log-company-cargo',
      directory: path.resolve(__dirname, 'migrations'),
      context: { plugin: this },
    });
    registerCargoOrderHooks(this.db);
    registerCargoBinding(this);
    registerRussianClientDeleteErrors(this.app);
  }

  async install(): Promise<void> {
    await installCargoConstraints(this.db);
    await installCargoWorkspace(this.app);
  }

  async afterEnable(): Promise<void> {
    await installCargoWorkspace(this.app);
  }
}
