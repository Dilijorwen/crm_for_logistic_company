/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { Plugin } from '@nocobase/client';
import models from '../widgets/process-discussion';
import { listenForDiscussionNotices } from './discussionInbox';

export class PluginProcessDiscussionClient extends Plugin {
  private stopListening?: () => void;

  async load() {
    this.flowEngine.registerModels(models);
    this.stopListening?.();
    this.stopListening = listenForDiscussionNotices(this.app);
  }

  async unload() {
    this.stopListening?.();
  }
}

export default PluginProcessDiscussionClient;
