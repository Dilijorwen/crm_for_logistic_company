/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Plugin } from '@nocobase/server';
import { AssignPermitDocumentNumber } from '../application/AssignPermitDocumentNumber';
import { CheckPermitDocumentStatus } from '../application/CheckPermitDocumentStatus';
import { NotifyPermitDocumentDeadlines } from '../application/NotifyPermitDocumentDeadlines';
import { SchedulePermitDocumentSync } from '../application/SchedulePermitDocumentSync';
import { SynchronizePermitDocument } from '../application/SynchronizePermitDocument';
import { RefreshPermitDocumentLifecycle } from '../application/RefreshPermitDocumentLifecycle';
import { FetchJsonTransport } from '../infrastructure/http/FetchJsonTransport';
import { FetchTextTransport } from '../infrastructure/http/FetchTextTransport';
import { NocoBasePermitDocumentRepository } from '../infrastructure/nocobase/NocoBasePermitDocumentRepository';
import { NocoBasePermitDocumentNumberingRepository } from '../infrastructure/nocobase/NocoBasePermitDocumentNumberingRepository';
import { NocoBasePermitDocumentNotifications } from '../infrastructure/nocobase/NocoBasePermitDocumentNotifications';
import { NocoBasePermitDocumentPairAccess } from '../infrastructure/nocobase/NocoBasePermitDocumentPairAccess';
import { NocoBasePermitDocumentSyncQueue } from '../infrastructure/nocobase/NocoBasePermitDocumentSyncQueue';
import { NocoBaseSyncLogger, SystemSyncClock } from '../infrastructure/nocobase/SystemSyncSupport';
import { CompositePermitRegistryGateway } from '../infrastructure/registry/CompositePermitRegistryGateway';
import { EaeuPermitRegistryClient, IntlMoscowDateProvider } from '../infrastructure/registry/EaeuPermitRegistryClient';
import { EaeuResponseParser } from '../infrastructure/registry/EaeuResponseParser';
import { FsaAuthTokenProvider } from '../infrastructure/registry/FsaAuthTokenProvider';
import { FsaPermitRegistryClient } from '../infrastructure/registry/FsaPermitRegistryClient';
import { FsaResponseParser } from '../infrastructure/registry/FsaResponseParser';
import { SwisPermitRegistryClient } from '../infrastructure/registry/SwisPermitRegistryClient';
import { SwisResponseParser } from '../infrastructure/registry/SwisResponseParser';
import { PermitDocumentValidationHooks } from '../interfaces/hooks/PermitDocumentValidationHooks';
import { PermitDocumentNumberingHooks } from '../interfaces/hooks/PermitDocumentNumberingHooks';
import { PermitDocumentStatusNotifications } from '../interfaces/hooks/PermitDocumentStatusNotifications';
import { PermitDocumentManagedFieldsGuard } from '../interfaces/http/PermitDocumentManagedFieldsGuard';
import { PermitDocumentSubmitSyncMiddleware } from '../interfaces/http/PermitDocumentSubmitSyncMiddleware';
import { PermitDocumentSyncController } from '../interfaces/http/PermitDocumentSyncController';
import { PermitDocumentWorkspaceController } from '../interfaces/http/PermitDocumentWorkspaceController';
import { PermitDocumentSyncScheduler } from '../interfaces/scheduling/PermitDocumentSyncScheduler';

const DEFAULT_FSA_BASE_URL = 'https://pub.fsa.gov.ru';
const DEFAULT_EAEU_BASE_URL = 'https://nsi.eaeunion.org';
const DEFAULT_SWIS_BASE_URL = 'https://swis.trade.kg';

export class PermitDocumentsModule {
  private scheduler: PermitDocumentSyncScheduler | null = null;
  private statusNotifications: PermitDocumentStatusNotifications | null = null;

  constructor(private readonly plugin: Plugin) {}

  initialize(): void {
    const repository = new NocoBasePermitDocumentRepository(this.plugin);
    const queue = new NocoBasePermitDocumentSyncQueue(this.plugin);
    const logger = new NocoBaseSyncLogger(this.plugin);
    const clock = new SystemSyncClock();
    const transport = new FetchJsonTransport();
    const textTransport = new FetchTextTransport();
    const fsaBaseUrl = this.urlFromEnvironment('FSA_BASE_URL', DEFAULT_FSA_BASE_URL);
    const eaeuBaseUrl = this.urlFromEnvironment('EAEU_BASE_URL', DEFAULT_EAEU_BASE_URL);
    const swisBaseUrl = this.urlFromEnvironment('SWIS_BASE_URL', DEFAULT_SWIS_BASE_URL);
    const tokenProvider = new FsaAuthTokenProvider(
      transport,
      fsaBaseUrl,
      process.env.FSA_USERNAME || '',
      process.env.FSA_PASSWORD || '',
    );
    const fsa = new FsaPermitRegistryClient(transport, tokenProvider, new FsaResponseParser(), fsaBaseUrl);
    const eaeu = new EaeuPermitRegistryClient(
      transport,
      new EaeuResponseParser(),
      new IntlMoscowDateProvider(),
      eaeuBaseUrl,
    );
    const swis = new SwisPermitRegistryClient(textTransport, new SwisResponseParser(), swisBaseUrl);
    const registry = new CompositePermitRegistryGateway([eaeu, swis, fsa]);
    const synchronize = new SynchronizePermitDocument(repository, registry, clock, logger, fsa);
    const checkStatus = new CheckPermitDocumentStatus(repository, registry, clock, logger);
    const schedule = new SchedulePermitDocumentSync(repository, queue, clock, logger);

    new PermitDocumentValidationHooks(this.plugin, repository).register();
    const numberingRepository = new NocoBasePermitDocumentNumberingRepository(this.plugin);
    const assignNumber = new AssignPermitDocumentNumber(
      numberingRepository,
      new NocoBasePermitDocumentPairAccess(this.plugin),
    );
    new PermitDocumentNumberingHooks(this.plugin, numberingRepository, assignNumber).register();
    new PermitDocumentManagedFieldsGuard(this.plugin).register();
    new PermitDocumentSubmitSyncMiddleware(this.plugin, repository, synchronize, logger).register();
    new PermitDocumentSyncController(this.plugin, synchronize).register();
    new PermitDocumentWorkspaceController(this.plugin, repository).register();
    const notifications = new NocoBasePermitDocumentNotifications(this.plugin);
    this.statusNotifications = new PermitDocumentStatusNotifications(this.plugin, notifications);
    this.statusNotifications.register();
    this.scheduler = new PermitDocumentSyncScheduler(
      this.plugin,
      synchronize,
      checkStatus,
      schedule,
      logger,
      new RefreshPermitDocumentLifecycle(repository, clock),
      new NotifyPermitDocumentDeadlines(notifications, clock),
      notifications,
    );
    this.scheduler.register();
  }

  dispose(): void {
    this.scheduler?.dispose();
    this.scheduler = null;
    this.statusNotifications?.dispose();
    this.statusNotifications = null;
  }

  private urlFromEnvironment(name: string, fallback: string): string {
    const value = process.env[name]?.trim() || fallback;
    return value.replace(/\/$/, '');
  }
}
