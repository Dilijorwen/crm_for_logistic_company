/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Plugin } from '@nocobase/server';
import { ValidateProcessParents } from '../../application/ValidateProcessParents';
import { ValidateProcessStatusChange } from '../../application/ValidateProcessStatusChange';
import type { ProcessGovernanceRepository } from '../../application/ports/ProcessGovernanceRepository';
import { ProcessGovernanceError } from '../../domain/process/ProcessGovernanceError';
import { extractIdentifier, normalizeIdentifiers, type EntityId } from '../../domain/shared/Identifiers';
import { asRecord, httpError, type ResourceAction } from '../actionValues';
import { parentLinks, parentSelection } from './parentLinks';
import {
  extractProcessRoleNames,
  processGovernanceErrorMessage,
  processGovernanceErrorStatus,
} from '../ProcessGovernanceHttpError';

const PROCESS_COLLECTION = 'customs_processes';
const HISTORY_COLLECTION = 'process_history';
const PARENT_LINKS_COLLECTION = 'customs_process_parent_links';
const PARENT_FIELD = 'parent_processes';
const STATUS_FIELD = 'status';

interface ActionContext {
  state?: {
    currentRole?: unknown;
    currentRoles?: unknown;
  };
  t?: (key: string, options: { ns: string }) => string;
  throw?: (status: number, message: string) => never;
  action?: ResourceAction;
}

export class ProcessGovernancePreActions {
  constructor(
    private readonly plugin: Plugin,
    private readonly repository: ProcessGovernanceRepository,
    private readonly validateParents: ValidateProcessParents,
    private readonly validateStatusChange: ValidateProcessStatusChange,
  ) {}

  register(): void {
    this.plugin.app.resourcer.registerPreActionHandler(`${PROCESS_COLLECTION}:create`, this.processAction);
    this.plugin.app.resourcer.registerPreActionHandler(`${PROCESS_COLLECTION}:update`, this.processAction);
    for (const action of ['add', 'set', 'remove']) {
      this.plugin.app.resourcer.registerPreActionHandler(
        `${PROCESS_COLLECTION}.${PARENT_FIELD}:${action}`,
        this.parentRelation,
      );
    }
    for (const action of ['create', 'update']) {
      this.plugin.app.resourcer.registerPreActionHandler(`${PARENT_LINKS_COLLECTION}:${action}`, this.parentLink);
    }
    for (const action of ['create', 'update', 'destroy']) {
      this.plugin.app.resourcer.registerPreActionHandler(`${HISTORY_COLLECTION}:${action}`, this.denyHistoryWrite);
    }
  }

  private readonly processAction = async (context: ActionContext, next: () => Promise<unknown>): Promise<void> => {
    await this.mapErrors(context, async () => {
      const values = asRecord(context.action?.params?.values);
      const processId =
        context.action?.actionName === 'create'
          ? extractIdentifier(values.id)
          : extractIdentifier(context.action?.params?.filterByTk ?? context.action?.params?.resourceIndex);

      await this.validateStatus(context, values, processId);

      if (Object.prototype.hasOwnProperty.call(values, PARENT_FIELD)) {
        await this.validateParents.execute({
          processId,
          parentIds: normalizeIdentifiers(values[PARENT_FIELD]),
        });
      }
      await next();
    });
  };

  private async validateStatus(
    context: ActionContext,
    values: Record<string, unknown>,
    processId: EntityId | null,
  ): Promise<void> {
    if (!Object.prototype.hasOwnProperty.call(values, STATUS_FIELD)) {
      return;
    }
    const roleNames = extractProcessRoleNames(context);
    if (roleNames === null) {
      return;
    }

    const isCreate = context.action?.actionName === 'create';
    const currentProcess = !isCreate && processId !== null ? await this.repository.findProcess(processId) : null;
    this.validateStatusChange.execute({
      roleNames,
      currentStatus: currentProcess?.status,
      requestedStatus: values[STATUS_FIELD],
      isExistingProcess: Boolean(currentProcess),
    });
  }

  private readonly parentRelation = async (context: ActionContext, next: () => Promise<unknown>): Promise<void> => {
    await this.mapErrors(context, async () => {
      const selection = await parentSelection(context.action, (id) => this.repository.getParentIds(id));
      if (selection) {
        await this.validateParents.execute({ processId: selection.childId, parentIds: selection.parentIds });
      }
      await next();
    });
  };

  private readonly parentLink = async (context: ActionContext, next: () => Promise<unknown>): Promise<void> => {
    await this.mapErrors(context, async () => {
      for (const { childId, parentIds } of parentLinks(context.action?.params?.values, 'process')) {
        await this.validateParents.execute({ processId: childId, parentIds });
      }
      await next();
    });
  };

  private readonly denyHistoryWrite = async (context: ActionContext): Promise<void> => {
    const message = 'История процессов создается автоматически и недоступна для ручного изменения.';
    if (context.throw) {
      context.throw(403, message);
    }
    throw httpError(403, message);
  };

  private async mapErrors(context: ActionContext, work: () => Promise<void>): Promise<void> {
    try {
      await work();
    } catch (error) {
      if (error instanceof ProcessGovernanceError) {
        const status = processGovernanceErrorStatus(error);
        const message = processGovernanceErrorMessage(context, error);
        if (context.throw) {
          context.throw(status, message);
        }
        throw httpError(status, message);
      }
      throw error;
    }
  }
}
