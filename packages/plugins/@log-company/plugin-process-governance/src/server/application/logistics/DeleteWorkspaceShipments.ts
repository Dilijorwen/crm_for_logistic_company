/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { asRecord } from '../../../shared/record';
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

export interface ProcessDeletionMembers {
  number: string;
  runIds: string[];
  shipmentIds: string[];
}

export interface WorkspaceDeletionSession {
  processMembers(numbers: string[], lock: boolean): Promise<ProcessDeletionMembers[]>;
  select(rowIds: string[]): Promise<WorkspaceDeletionSelection>;
  lockSelection(selection: WorkspaceDeletionSelection, verifyPreview?: boolean): Promise<WorkspaceDeletionSelection>;
  findLinks(selection: WorkspaceDeletionSelection): Promise<WorkspaceDeletionLink[]>;
  permittedRecords(
    kind: 'run' | 'shipment',
    action: 'list' | 'destroy',
    ids: string[],
    links?: WorkspaceDeletionLink[],
  ): Promise<Map<string, WorkspaceDeletionRecord>>;
  /** Undefined without the documents plugin, null while a selected owner is being edited. */
  documentRevision(selection: WorkspaceDeletionSelection): Promise<string | null | undefined>;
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
    'Изменились записи, их связи или документы. Повторите предпросмотр перед удалением.',
  );
}

const emptySelection: WorkspaceDeletionSelection = { runIds: [], shipmentIds: [] };

function combine(input: WorkspaceDeletionSelection, processes: ProcessDeletionMembers[]): WorkspaceDeletionSelection {
  return {
    ...input,
    runIds: [...new Set([...input.runIds, ...processes.flatMap((process) => process.runIds)])],
    shipmentIds: [...new Set([...input.shipmentIds, ...processes.flatMap((process) => process.shipmentIds)])],
  };
}

function exceedsLimit(selection: WorkspaceDeletionSelection) {
  return selection.runIds.length + selection.shipmentIds.length > WORKSPACE_DELETION_LIMIT;
}

function limitError() {
  return new WorkspaceDeletionError(
    'INVALID_SELECTION',
    `Выберите не более ${WORKSPACE_DELETION_LIMIT} ТС и карточек ДТ с учётом состава процессов.`,
  );
}

/** One shipment may have several selected rows and may be carried in several runs. */
export class DeleteWorkspaceShipments {
  constructor(private readonly unitOfWork: WorkspaceDeletionUnitOfWork) {}

  async selectionAvailability(value: unknown): Promise<WorkspaceDeletionAvailability> {
    const selection = this.parseSelection(asRecord(value), true);
    return this.unitOfWork.run(async (session) => {
      const { availability } = await this.inspectCandidates(session, selection);
      if (!selection.processNumbers) return availability;
      const processes = await session.processMembers(selection.processNumbers, false);
      const candidates = processes.filter((process) => !exceedsLimit(process));
      const { availability: members } = await this.inspectCandidates(session, combine(emptySelection, candidates));
      availability.processes = Object.fromEntries(
        selection.processNumbers.map((number) => {
          const process = processes.find((entry) => entry.number === number);
          if (!process) return [number, 'notFound'];
          if (exceedsLimit(process)) return [number, 'tooLarge'];
          const forbidden =
            process.runIds.some((id) => members.runs[id] !== null) ||
            process.shipmentIds.some((id) => members.shipments[id] !== null);
          if (forbidden) return [number, 'processForbidden'];
          (availability.processSizes ??= {})[number] = {
            runs: process.runIds.length,
            shipments: process.shipmentIds.length,
          };
          return [number, null];
        }),
      );
      return availability;
    });
  }

  async previewSelection(value: unknown): Promise<WorkspaceDeletionPreview> {
    const selection = this.parseSelection(asRecord(value), true);
    this.assertNonEmpty(selection);
    return this.unitOfWork.run(async (session) => {
      const expanded = await this.expand(session, selection);
      return this.preview(session, expanded.selection, expanded.processes);
    });
  }

  async executeSelection(value: unknown): Promise<WorkspaceDeletionSelection> {
    const input = asRecord(value);
    const revision = input.expectedRevision;
    if (revision !== undefined && (typeof revision !== 'string' || !/^[a-f0-9]{64}$/.test(revision))) {
      throw new WorkspaceDeletionError('INVALID_SELECTION', 'Повторно проверьте выбранные записи перед удалением.');
    }
    const inputSelection = this.parseSelection(input, revision !== undefined);
    this.assertNonEmpty(inputSelection);
    if (inputSelection.processNumbers && !revision) {
      throw new WorkspaceDeletionError('INVALID_SELECTION', 'Перед удалением процесса проверьте его состав.');
    }
    return this.unitOfWork.run(async (session) => {
      let locks: WorkspaceDeletionSelection;
      let selection: WorkspaceDeletionSelection;
      try {
        const expanded = await this.expand(session, inputSelection);
        selection = expanded.selection;
        const { runIds, shipmentIds } = selection;
        locks = await session.lockSelection(selection, revision !== undefined);
        if (selection.processNumbers) {
          const locked = await session.processMembers(selection.processNumbers, true);
          if (JSON.stringify(locked) !== JSON.stringify(expanded.processes)) throw selectionChanged();
        }
        if (revision === undefined) {
          for (const id of shipmentIds) await session.assertShipmentDeletion(id);
          for (const id of runIds) await session.assertRunDeletion(id);
        } else if ((await this.preview(session, selection, expanded.processes)).revision !== revision) {
          throw selectionChanged();
        }
      } catch (error) {
        if (revision !== undefined && error instanceof WorkspaceDeletionError && error.code === 'NOT_FOUND') {
          throw selectionChanged();
        }
        throw error;
      }
      const { runIds, shipmentIds } = selection;
      if (shipmentIds.length) {
        await session.detachShipments(locks);
        await session.destroyShipments(shipmentIds);
      }
      if (runIds.length) await session.destroyRuns(runIds);
      return selection;
    });
  }

  private async expand(session: WorkspaceDeletionSession, input: WorkspaceDeletionSelection) {
    if (!input.processNumbers) return { selection: input, processes: [] };
    const processes = await session.processMembers(input.processNumbers, false);
    if (processes.length !== input.processNumbers.length) {
      throw new WorkspaceDeletionError('NOT_FOUND', 'Часть выбранных процессов недоступна. Обновите список.');
    }
    const selection = combine(input, processes);
    if (exceedsLimit(selection)) throw limitError();
    return { selection, processes };
  }

  private async inspectCandidates(
    session: WorkspaceDeletionSession,
    { runIds, shipmentIds }: WorkspaceDeletionSelection,
  ) {
    const links = await session.findLinks({ shipmentIds, runIds: [] });
    const runs = await session.permittedRecords('run', 'list', [
      ...new Set([...runIds, ...links.map((link) => link.runId)]),
    ]);
    const shipments = await session.permittedRecords('shipment', 'list', shipmentIds, links);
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
    processes: ProcessDeletionMembers[],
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
      throw new WorkspaceDeletionError('FORBIDDEN', 'Для удаления выбранной карточки ДТ нужен доступ к её ТС.');
    }

    for (const process of processes) {
      const members = new Set(process.runIds);
      const cards = new Set(process.shipmentIds);
      if (links.some((link) => cards.has(link.shipmentId) && !members.has(link.runId))) throw selectionChanged();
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
      runLinks,
    );

    const records = (ids: string[], visible: Map<string, WorkspaceDeletionRecord>) =>
      ids
        .sort()
        .map((id) => visible.get(id))
        .filter((record): record is WorkspaceDeletionRecord => record !== undefined);
    const impact = {
      ...(selection.processNumbers && { processNumbers: selection.processNumbers }),
      runs: records([...removedRuns], runs),
      shipments: records([...removedShipments], shipments),
      standaloneShipments: records([...standaloneShipments.keys()], standaloneShipments),
      affectedRuns: records(affectedRunIds, runs),
      emptiedRuns: records(
        affectedRunIds.filter((id) => !survivingRunIds.has(id)),
        runs,
      ),
    };
    // A shared card can gain or lose an attachment to a selected vehicle without becoming standalone.
    const selectedLinks = links
      .concat(runLinks.filter((link) => removedRuns.has(link.runId) && !removedShipments.has(link.shipmentId)))
      .map(({ runId, shipmentId }) => `${runId}:${shipmentId}`)
      .sort();
    const documents = await session.documentRevision(selection);
    if (documents === null) throw selectionChanged();
    return { ...impact, revision: session.revision(JSON.stringify({ impact, selectedLinks, processes, documents })) };
  }

  private parseSelection(input: Record<string, unknown>, hasLimit: boolean): WorkspaceDeletionSelection {
    const numbers = input.processNumbers === undefined ? [] : input.processNumbers;
    if (
      !Array.isArray(numbers) ||
      numbers.length > WORKSPACE_DELETION_LIMIT ||
      numbers.some(
        (number) => typeof number !== 'string' || !/^[1-9]\d{0,9}$/.test(number) || Number(number) > 2147483647,
      )
    ) {
      throw new WorkspaceDeletionError('INVALID_SELECTION', 'Выбраны некорректные процессы.');
    }
    if (
      hasLimit &&
      Array.isArray(input.runIds) &&
      Array.isArray(input.shipmentIds) &&
      input.runIds.length + input.shipmentIds.length > WORKSPACE_DELETION_LIMIT
    )
      throw limitError();
    return {
      runIds: this.identifiers(input.runIds),
      shipmentIds: this.identifiers(input.shipmentIds),
      ...(numbers.length && { processNumbers: [...new Set<string>(numbers)].sort() }),
    };
  }

  private assertNonEmpty(selection: WorkspaceDeletionSelection): void {
    if (!selection.processNumbers && !selection.runIds.length && !selection.shipmentIds.length) {
      throw new WorkspaceDeletionError('INVALID_SELECTION', 'Отметьте процесс, ТС или карточку ДТ для удаления.');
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
