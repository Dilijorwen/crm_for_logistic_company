/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import PluginFileManager from '@nocobase/plugin-file-manager/server';
import type { Plugin } from '@nocobase/server';
import { DiscardPendingDiscussionAttachment } from '../application/DiscardPendingDiscussionAttachment';
import { EnsureDiscussionCascade } from '../application/EnsureDiscussionCascade';
import { NocoBaseDiscussionAttachmentRepository } from '../infrastructure/nocobase/NocoBaseDiscussionAttachmentRepository';
import { NocoBaseDiscussionCascadeGateway } from '../infrastructure/nocobase/NocoBaseDiscussionCascadeGateway';
import { NocoBaseDiscussionLogger } from '../infrastructure/nocobase/NocoBaseDiscussionLogger';
import { DiscussionAttachmentsController } from '../interfaces/http/DiscussionAttachmentsController';

import { WriteRunDiscussionComment } from '../application/WriteRunDiscussionComment';
import { DiscussionMentionDelivery } from '../infrastructure/nocobase/DiscussionMentionDelivery';
import { NocoBaseRunDiscussion } from '../infrastructure/nocobase/NocoBaseRunDiscussion';
import { RunDiscussionController } from '../interfaces/http/RunDiscussionController';

import { ProcessDiscussionDestination } from '../infrastructure/nocobase/ProcessDiscussionDestination';
import { DiscussionSources } from '../infrastructure/nocobase/DiscussionSources';

export class ProcessDiscussionModule {
  constructor(private readonly plugin: Plugin) {}

  initialize() {
    const cascadeGateway = new NocoBaseDiscussionCascadeGateway(this.plugin);
    const attachments = new NocoBaseDiscussionAttachmentRepository(this.plugin);
    const runDiscussion = new NocoBaseRunDiscussion(this.plugin.db);
    this.plugin.db.on(
      'logistics.processNumbersTransferred',
      (event: Parameters<NocoBaseRunDiscussion['transfer']>[0]) => runDiscussion.transfer(event),
    );
    const write = new WriteRunDiscussionComment(attachments, runDiscussion);
    new RunDiscussionController(
      this.plugin,
      runDiscussion,
      write,
      (ctx) => new DiscussionMentionDelivery(this.plugin, ctx, runDiscussion),
    ).register();
    const logger = new NocoBaseDiscussionLogger(this.plugin);

    new EnsureDiscussionCascade(cascadeGateway).execute();
    new DiscussionAttachmentsController(
      this.plugin,
      new DiscardPendingDiscussionAttachment(attachments),
      logger,
    ).register();
    return {
      sources: new DiscussionSources(this.plugin.db, this.plugin.app.pm.get(PluginFileManager)),
      destination: new ProcessDiscussionDestination(this.plugin, runDiscussion, write),
    };
  }
}
