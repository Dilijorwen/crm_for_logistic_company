/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { describe, expect, it, vi } from 'vitest';
import {
  DeleteWorkspaceShipments,
  WorkspaceDeletionError,
  type WorkspaceDeletionSession,
} from '../DeleteWorkspaceShipments';

function setup(emptyRuns: string[] = []) {
  const session: WorkspaceDeletionSession = {
    processMembers: vi.fn(async () => []),
    select: vi.fn(async () => ({ shipmentIds: ['100'], runIds: ['10', '11'] })),
    lockSelection: vi.fn(async ({ shipmentIds }) => ({ shipmentIds, runIds: shipmentIds.length ? ['10', '11'] : [] })),
    findLinks: vi.fn(async () => []),
    permittedRecords: vi.fn(async () => new Map()),
    documentRevision: vi.fn(async () => undefined),
    revision: vi.fn(() => ''),
    assertShipmentDeletion: vi.fn(async () => undefined),
    assertRunDeletion: vi.fn(async () => undefined),
    findRunsEmptiedBy: vi.fn(async () => emptyRuns),
    detachShipments: vi.fn(async () => undefined),
    destroyShipments: vi.fn(async () => undefined),
    destroyRuns: vi.fn(async () => undefined),
  };
  const transaction = {
    run: <T>(work: (value: WorkspaceDeletionSession) => Promise<T>) => work(session),
  };
  const run = vi.spyOn(transaction, 'run');
  return { useCase: new DeleteWorkspaceShipments(transaction), session, run };
}

describe('DeleteWorkspaceShipments', () => {
  it('deduplicates selected rows and preserves runs which still have shipments', async () => {
    const { useCase, session } = setup();
    expect(await useCase.execute(['10:100', '10:100', '11:100'])).toEqual({
      shipments: 1,
      runs: 0,
      shipmentIds: ['100'],
      runIds: [],
    });
    expect(session.select).toHaveBeenCalledWith(['10:100', '11:100']);
    expect(session.destroyShipments).toHaveBeenCalledWith(['100']);
    expect(session.destroyRuns).not.toHaveBeenCalled();
  });

  it('deletes every affected run which would become empty', async () => {
    const { useCase, session } = setup(['10', '11']);
    expect(await useCase.execute(['10:100'])).toEqual({
      shipments: 1,
      runs: 2,
      shipmentIds: ['100'],
      runIds: ['10', '11'],
    });
    expect(session.assertRunDeletion).toHaveBeenCalledWith('10');
    expect(session.assertRunDeletion).toHaveBeenCalledWith('11');
    expect(session.destroyRuns).toHaveBeenCalledWith(['10', '11']);
  });

  it('checks run permissions before changing any source data', async () => {
    const { useCase, session } = setup(['10']);
    vi.mocked(session.assertRunDeletion).mockRejectedValue(new WorkspaceDeletionError('FORBIDDEN', 'denied'));
    await expect(useCase.execute(['10:100'])).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(session.detachShipments).not.toHaveBeenCalled();
    expect(session.destroyShipments).not.toHaveBeenCalled();
  });

  it('rejects invalid and empty selections without starting a transaction', async () => {
    const { useCase, run } = setup();
    for (const value of [null, [], ['10:0'], ['invalid'], new Array(201).fill('10:100')]) {
      await expect(useCase.execute(value)).rejects.toMatchObject({ code: 'INVALID_SELECTION' });
    }
    expect(run).not.toHaveBeenCalled();
  });

  it('does not mutate data when the selected link no longer exists', async () => {
    const { useCase, session } = setup();
    vi.mocked(session.select).mockRejectedValue(new WorkspaceDeletionError('NOT_FOUND', 'missing'));
    await expect(useCase.execute(['10:100'])).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(session.detachShipments).not.toHaveBeenCalled();
  });

  it('propagates a storage failure to the unit of work for rollback', async () => {
    const { useCase, session } = setup(['10']);
    vi.mocked(session.destroyShipments).mockRejectedValue(new Error('storage unavailable'));
    await expect(useCase.execute(['10:100'])).rejects.toThrow('storage unavailable');
    expect(session.destroyRuns).not.toHaveBeenCalled();
  });
});

describe('Удаление отмеченных записей', () => {
  it('ограничивает размер проверки, сохраняя совместимость удаления без предпросмотра', async () => {
    const { useCase, run } = setup();
    const selection = { runIds: [], shipmentIds: Array.from({ length: 201 }, (_, index) => String(index + 1)) };
    await expect(useCase.selectionAvailability(selection)).rejects.toMatchObject({ code: 'INVALID_SELECTION' });
    await expect(useCase.previewSelection(selection)).rejects.toMatchObject({ code: 'INVALID_SELECTION' });
    await expect(useCase.executeSelection({ ...selection, expectedRevision: 'a'.repeat(64) })).rejects.toMatchObject({
      code: 'INVALID_SELECTION',
    });
    expect(run).not.toHaveBeenCalled();
    await expect(useCase.executeSelection(selection)).resolves.toEqual(selection);
  });

  it('удаляет поставку из всех связей и оставляет машины, даже если они опустели', async () => {
    const { useCase, session } = setup(['10', '11']);
    await expect(
      useCase.executeSelection({
        runIds: [],
        shipmentIds: ['100', '100'],
      }),
    ).resolves.toEqual({ runIds: [], shipmentIds: ['100'] });
    expect(session.detachShipments).toHaveBeenCalledWith({ shipmentIds: ['100'], runIds: ['10', '11'] });
    expect(session.findRunsEmptiedBy).not.toHaveBeenCalled();
    expect(session.destroyRuns).not.toHaveBeenCalled();
  });

  it('запрашивает удаление только явно отмеченных машин', async () => {
    const { useCase, session } = setup();
    await useCase.executeSelection({ runIds: ['20'], shipmentIds: [] });
    expect(session.assertRunDeletion).toHaveBeenCalledWith('20');
    expect(session.destroyRuns).toHaveBeenCalledWith(['20']);
    expect(session.destroyShipments).not.toHaveBeenCalled();
  });

  it('проверяет все выбранные записи до первого изменения', async () => {
    const { useCase, session } = setup();
    vi.mocked(session.assertRunDeletion).mockRejectedValue(new WorkspaceDeletionError('FORBIDDEN', 'denied'));
    await expect(useCase.executeSelection({ runIds: ['20'], shipmentIds: ['100'] })).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    expect(session.detachShipments).not.toHaveBeenCalled();
    expect(session.destroyShipments).not.toHaveBeenCalled();
  });
});

describe('Удаление процесса целиком', () => {
  const members = { number: '7', runIds: ['10', '11'], shipmentIds: ['100'] };
  const selection = { processNumbers: ['7'], runIds: [], shipmentIds: [] };

  function prepare() {
    const { useCase, session } = setup();
    vi.mocked(session.processMembers).mockResolvedValue([members]);
    vi.mocked(session.findLinks).mockImplementation(async ({ runIds, shipmentIds }) =>
      members.runIds
        .filter((runId) => runIds.includes(runId) || shipmentIds.includes('100'))
        .map((runId) => ({ runId, shipmentId: '100' })),
    );
    vi.mocked(session.permittedRecords).mockImplementation(
      async (_, __, ids) => new Map(ids.map((id) => [id, { id, number: id }])),
    );
    vi.mocked(session.revision).mockReturnValue('a'.repeat(64));
    return { useCase, session };
  }

  it('проверяет состав под блокировкой и удаляет общую карточку один раз при смешанном выборе', async () => {
    const { useCase, session } = prepare();
    const mixed = { ...selection, runIds: ['10', '12'], shipmentIds: ['100', '101'] };
    const preview = await useCase.previewSelection(mixed);
    expect(preview.processNumbers).toEqual(['7']);
    expect(preview.runs.map(({ id }) => id)).toEqual(['10', '11', '12']);
    expect(preview.shipments.map(({ id }) => id)).toEqual(['100', '101']);
    expect(session.documentRevision).toHaveBeenCalledWith({ ...mixed, runIds: ['10', '12', '11'] });
    await useCase.executeSelection({ ...mixed, expectedRevision: preview.revision });
    expect(session.documentRevision).toHaveBeenCalledTimes(2);
    expect(session.processMembers).toHaveBeenLastCalledWith(['7'], true);
    expect(session.destroyShipments).toHaveBeenCalledWith(['100', '101']);
    expect(session.destroyRuns).toHaveBeenCalledWith(['10', '12', '11']);
  });

  it('подтверждает число уникальных ТС и карточек доступного процесса', async () => {
    const { useCase } = prepare();
    expect(await useCase.selectionAvailability(selection)).toEqual({
      processes: { '7': null },
      processSizes: { '7': { runs: 2, shipments: 1 } },
      runs: {},
      shipments: {},
    });
  });

  it('не раскрывает состав при отказе в удалении одного из ТС и останавливает всю операцию', async () => {
    const { useCase, session } = prepare();
    const preview = await useCase.previewSelection(selection);
    vi.mocked(session.permittedRecords).mockImplementation(
      async (_, action, ids) =>
        new Map(ids.filter((id) => action !== 'destroy' || id !== '11').map((id) => [id, { id, number: id }])),
    );
    expect(await useCase.selectionAvailability(selection)).toEqual({
      processes: { '7': 'processForbidden' },
      runs: {},
      shipments: {},
    });
    await expect(useCase.executeSelection({ ...selection, expectedRevision: preview.revision })).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    expect(session.documentRevision).toHaveBeenCalledTimes(1);
    expect(session.detachShipments).not.toHaveBeenCalled();
    expect(session.destroyRuns).not.toHaveBeenCalled();
  });

  it('не удаляет устаревший набор, если за время получения блокировок добавилась карточка', async () => {
    const { useCase, session } = prepare();
    const preview = await useCase.previewSelection(selection);
    vi.mocked(session.processMembers).mockImplementation(async (_, lock) =>
      lock ? [{ ...members, shipmentIds: ['100', '101'] }] : [members],
    );
    await expect(useCase.executeSelection({ ...selection, expectedRevision: preview.revision })).rejects.toMatchObject({
      code: 'SELECTION_CHANGED',
    });
    expect(session.detachShipments).not.toHaveBeenCalled();
    expect(session.destroyRuns).not.toHaveBeenCalled();
  });

  it('требует проверку перед удалением и отклоняет несуществующий или неверный номер', async () => {
    const { useCase, session } = setup();
    await expect(useCase.executeSelection(selection)).rejects.toMatchObject({ code: 'INVALID_SELECTION' });
    for (const processNumbers of [null, ['0'], [5], ['2147483648'], '5']) {
      await expect(useCase.previewSelection({ ...selection, processNumbers })).rejects.toMatchObject({
        code: 'INVALID_SELECTION',
      });
    }
    await expect(useCase.previewSelection(selection)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(session.lockSelection).not.toHaveBeenCalled();
  });
});
