/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import {
  WORKSPACE_DELETION_LIMIT,
  type WorkspaceDeletionAvailability,
  type WorkspaceDeletionBlockReason,
  type WorkspaceDeletionInput,
  type WorkspaceDeletionPreview,
  type WorkspaceDeletionRecord,
} from '../../../shared/workspaceDeletion';

export class WorkspaceDeletionError extends Error {
  constructor(
    public readonly code: 'INVALID_SELECTION' | 'FORBIDDEN' | 'NOT_FOUND' | 'SELECTION_CHANGED',
    message: string,
  ) {
    super(message);
  }
}

export type WorkspaceDeletionSelection = WorkspaceDeletionInput;

export interface WorkspaceDeletionLink {
  shipmentId: string;
  runId: string;
}

export interface WorkspaceDeletionSession {
  select(rowIds: string[]): Promise<WorkspaceDeletionSelection>;
  lockSelection(selection: WorkspaceDeletionSelection, verifyPreview?: boolean): Promise<WorkspaceDeletionSelection>;
  findLinks(selection: WorkspaceDeletionSelection): Promise<WorkspaceDeletionLink[]>;
  permittedRecords(
    kind: 'run' | 'shipment',
    action: 'list' | 'destroy',
    ids: string[],
  ): Promise<Map<string, WorkspaceDeletionRecord>>;
  revision(value: string): string;
  assertShipmentDeletion(shipmentId: string): Promise<void>;
  assertRunDeletion(runId: string): Promise<void>;
  findRunsEmptiedBy(selection: WorkspaceDeletionSelection): Promise<string[]>;
  detachShipments(selection: WorkspaceDeletionSelection): Promise<void>;
  destroyShipments(ids: string[]): Promise<void>;
  destroyRuns(ids: string[]): Promise<void>;
}
export interface WorkspaceDeletionUnitOfWork {
  run<T>(work: (session: WorkspaceDeletionSession) => Promise<T>): Promise<T>;
}

function selectionChanged(): WorkspaceDeletionError {
  return new WorkspaceDeletionError(
    'SELECTION_CHANGED',
    'Состав или связи записей изменились. Проверьте выбор ещё раз.',
  );
}

/** One shipment may have several selected rows and may be carried in several runs. */
export class DeleteWorkspaceShipments {
  constructor(private readonly unitOfWork: WorkspaceDeletionUnitOfWork) {}

  async selectionAvailability(value: unknown): Promise<WorkspaceDeletionAvailability> {
    const selection = this.parseSelection(this.input(value), true);
    return this.unitOfWork.run(async (session) => (await this.inspectCandidates(session, selection)).availability);
  }

  async previewSelection(value: unknown): Promise<WorkspaceDeletionPreview> {
    const selection = this.parseSelection(this.input(value), true);
    this.assertNonEmpty(selection);
    return this.unitOfWork.run((session) => this.preview(session, selection));
  }

  async executeSelection(value: unknown): Promise<WorkspaceDeletionSelection> {
    const input = this.input(value);
    const revision = input.expectedRevision;
    if (revision !== undefined && (typeof revision !== 'string' || !/^[a-f0-9]{64}$/.test(revision))) {
      throw new WorkspaceDeletionError('INVALID_SELECTION', 'Повторно проверьте выбранные записи перед удалением.');
    }
    const selection = this.parseSelection(input, revision !== undefined);
    this.assertNonEmpty(selection);
    const { runIds, shipmentIds } = selection;
    return this.unitOfWork.run(async (session) => {
      let locks: WorkspaceDeletionSelection;
      try {
        locks = await session.lockSelection(selection, revision !== undefined);
        if (revision === undefined) {
          for (const id of shipmentIds) await session.assertShipmentDeletion(id);
          for (const id of runIds) await session.assertRunDeletion(id);
        } else if ((await this.preview(session, selection)).revision !== revision) {
          throw selectionChanged();
        }
      } catch (error) {
        if (revision !== undefined && error instanceof WorkspaceDeletionError && error.code === 'NOT_FOUND') {
          throw selectionChanged();
        }
        throw error;
      }
      if (shipmentIds.length) {
        await session.detachShipments(locks);
        await session.destroyShipments(shipmentIds);
      }
      if (runIds.length) await session.destroyRuns(runIds);
      return selection;
    });
  }

  private async inspectCandidates(
    session: WorkspaceDeletionSession,
    { runIds, shipmentIds }: WorkspaceDeletionSelection,
  ) {
    const links = await session.findLinks({ shipmentIds, runIds: [] });
    const runs = await session.permittedRecords('run', 'list', [
      ...new Set([...runIds, ...links.map((link) => link.runId)]),
    ]);
    const shipments = await session.permittedRecords('shipment', 'list', shipmentIds);
    const destroyableRuns = await session.permittedRecords(
      'run',
      'destroy',
      runIds.filter((id) => runs.has(id)),
    );
    const destroyableShipments = await session.permittedRecords(
      'shipment',
      'destroy',
      shipmentIds.filter((id) => shipments.has(id)),
    );
    const blockedShipments = new Set(links.filter((link) => !runs.has(link.runId)).map((link) => link.shipmentId));
    const availability: WorkspaceDeletionAvailability = {
      runs: Object.fromEntries(runIds.map((id) => [id, this.blockReason(runs.has(id), destroyableRuns.has(id))])),
      shipments: Object.fromEntries(
        shipmentIds.map((id) => [
          id,
          this.blockReason(shipments.has(id), destroyableShipments.has(id), blockedShipments.has(id)),
        ]),
      ),
    };
    return { availability, links, runs, shipments };
  }

  private blockReason(
    isVisible: boolean,
    canDestroy: boolean,
    hasHiddenRun = false,
  ): WorkspaceDeletionBlockReason | null {
    if (!isVisible) return 'notFound';
    if (!canDestroy) return 'forbidden';
    return hasHiddenRun ? 'linkedRunForbidden' : null;
  }

  private async preview(
    session: WorkspaceDeletionSession,
    selection: WorkspaceDeletionSelection,
  ): Promise<WorkspaceDeletionPreview> {
    const { availability, links, runs, shipments } = await this.inspectCandidates(session, selection);
    const reasons = [...Object.values(availability.runs), ...Object.values(availability.shipments)];
    if (reasons.includes('notFound')) {
      throw new WorkspaceDeletionError('NOT_FOUND', 'Часть выбранных записей недоступна. Обновите список.');
    }
    if (reasons.includes('forbidden')) {
      throw new WorkspaceDeletionError('FORBIDDEN', 'У вас нет права удалить часть выбранных записей.');
    }
    if (reasons.includes('linkedRunForbidden')) {
      throw new WorkspaceDeletionError('FORBIDDEN', 'Для удаления выбранной поставки нужен доступ к её рейсам.');
    }

    const removedRuns = new Set(selection.runIds);
    const removedShipments = new Set(selection.shipmentIds);
    const affectedRunIds = [...new Set(links.map((link) => link.runId))].filter((id) => !removedRuns.has(id));
    const runLinks = await session.findLinks({ runIds: [...removedRuns, ...affectedRunIds], shipmentIds: [] });
    const survivingRunIds = new Set(
      runLinks.filter((link) => !removedShipments.has(link.shipmentId)).map((link) => link.runId),
    );
    const unselectedShipmentIds = [
      ...new Set(
        runLinks
          .filter((link) => removedRuns.has(link.runId) && !removedShipments.has(link.shipmentId))
          .map((link) => link.shipmentId),
      ),
    ];
    const shipmentLinks = await session.findLinks({ runIds: [], shipmentIds: unselectedShipmentIds });
    const stillLinkedShipments = new Set(
      shipmentLinks.filter((link) => !removedRuns.has(link.runId)).map((link) => link.shipmentId),
    );
    const standaloneShipments = await session.permittedRecords(
      'shipment',
      'list',
      unselectedShipmentIds.filter((id) => !stillLinkedShipments.has(id)),
    );

    const records = (ids: string[], visible: Map<string, WorkspaceDeletionRecord>) =>
      ids
        .sort()
        .map((id) => visible.get(id))
        .filter((record): record is WorkspaceDeletionRecord => record !== undefined);
    const impact = {
      runs: records([...removedRuns], runs),
      shipments: records([...removedShipments], shipments),
      standaloneShipments: records([...standaloneShipments.keys()], standaloneShipments),
      affectedRuns: records(affectedRunIds, runs),
      emptiedRuns: records(
        affectedRunIds.filter((id) => !survivingRunIds.has(id)),
        runs,
      ),
    };
    const selectedLinks = links.map(({ runId, shipmentId }) => `${runId}:${shipmentId}`).sort();
    return { ...impact, revision: session.revision(JSON.stringify({ impact, selectedLinks })) };
  }

  private input(value: unknown): Record<string, unknown> {
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  }

  private parseSelection(input: Record<string, unknown>, hasLimit: boolean): WorkspaceDeletionSelection {
    if (
      hasLimit &&
      Array.isArray(input.runIds) &&
      Array.isArray(input.shipmentIds) &&
      input.runIds.length + input.shipmentIds.length > WORKSPACE_DELETION_LIMIT
    ) {
      throw new WorkspaceDeletionError(
        'INVALID_SELECTION',
        `Выберите не более ${WORKSPACE_DELETION_LIMIT} рейсов и поставок.`,
      );
    }
    return { runIds: this.identifiers(input.runIds), shipmentIds: this.identifiers(input.shipmentIds) };
  }

  private assertNonEmpty(selection: WorkspaceDeletionSelection): void {
    if (!selection.runIds.length && !selection.shipmentIds.length) {
      throw new WorkspaceDeletionError('INVALID_SELECTION', 'Отметьте рейсы или поставки для удаления.');
    }
  }

  private identifiers(value: unknown): string[] {
    if (
      !Array.isArray(value) ||
      value.some(
        (id) =>
          typeof id !== 'string' || !/^[1-9][0-9]{0,18}$/.test(id) || (id.length === 19 && id > '9223372036854775807'),
      )
    )
      throw new WorkspaceDeletionError('INVALID_SELECTION', 'Выбраны некорректные записи.');
    return [...new Set<string>(value)];
  }

  async execute(value: unknown): Promise<{ shipments: number; runs: number; shipmentIds: string[]; runIds: string[] }> {
    if (
      !Array.isArray(value) ||
      !value.length ||
      value.length > 200 ||
      value.some((id) => typeof id !== 'string' || !/^[1-9]\d*:[1-9]\d*$/.test(id))
    ) {
      throw new WorkspaceDeletionError('INVALID_SELECTION', 'Выберите от 1 до 200 строк с поставками.');
    }
    const rowIds = Array.from(new Set<string>(value));
    return this.unitOfWork.run(async (session) => {
      const selection = await session.select(rowIds);
      for (const id of selection.shipmentIds) await session.assertShipmentDeletion(id);
      const emptyRunIds = await session.findRunsEmptiedBy(selection);
      for (const id of emptyRunIds) await session.assertRunDeletion(id);
      await session.detachShipments(selection);
      await session.destroyShipments(selection.shipmentIds);
      if (emptyRunIds.length) await session.destroyRuns(emptyRunIds);
      return {
        shipments: selection.shipmentIds.length,
        runs: emptyRunIds.length,
        shipmentIds: selection.shipmentIds,
        runIds: emptyRunIds,
      };
    });
  }
}
