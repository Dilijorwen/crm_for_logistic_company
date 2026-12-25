/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { APIClient } from '@nocobase/client';
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App } from 'antd';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LogisticsService, normalizeRun } from '../../api/LogisticsService';
import { RunModal } from '../RunModal';

const stored = normalizeRun({
  id: '42',
  run_number: 14,
  registration_number_input: 'T123',
  transport_type: 'rail',
  departure_city: { id: '4', name: 'Чита' },
  manager: { id: '17', nickname: 'Основной менеджер' },
  declarant: { id: '18', nickname: 'Основной декларант' },
  managers: [{ id: '7', nickname: 'Менеджер' }],
  declarants: [{ id: '8', nickname: 'Декларант' }],
  parent_runs: [{ id: '41', run_number: 13 }],
});
const parent = normalizeRun({ id: '41', run_number: 13, transport_type: 'road', registration_number_input: 'C458' });

function setup(record: typeof stored | null, initialTab: 'run' | 'shipments' = 'run') {
  const service = new LogisticsService({ resource: vi.fn() } as unknown as APIClient);
  const create = vi.spyOn(service, 'createRun').mockResolvedValue(stored);
  const update = vi.spyOn(service, 'updateRun').mockResolvedValue(undefined);
  const linked = vi.spyOn(service, 'getRunShipments').mockResolvedValue([]);
  vi.spyOn(service, 'getAvailableShipments').mockResolvedValue([]);
  const onChanged = vi.fn().mockResolvedValue(undefined);
  const onClose = vi.fn();
  const modal = (run: typeof stored | null, open = true) => (
    <App>
      <RunModal
        open={open}
        run={run}
        runs={[stored, parent]}
        initialTab={initialTab}
        referenceData={{
          companies: [],
          chineseClients: [],
          customsWarehouses: [],
          contracts: [],
          users: [
            ...(stored.manager ? [stored.manager] : []),
            ...(stored.declarant ? [stored.declarant] : []),
            ...stored.managers,
            ...stored.declarants,
          ],
          declarants: [...(stored.declarant ? [stored.declarant] : []), ...stored.declarants],
          departureCities: [{ id: '4', label: 'Чита' }],
        }}
        service={service}
        permissions={{
          canViewRuns: true,
          canCreateRun: true,
          canUpdateRun: () => true,
          canDeleteRun: () => false,
          canCreateShipment: false,
          canUpdateShipment: () => false,
        }}
        onClose={onClose}
        onChanged={onChanged}
      />
    </App>
  );
  const view = render(modal(record));
  return {
    create,
    update,
    linked,
    onChanged,
    onClose,
    show: (run: typeof stored | null, open = true) => view.rerender(modal(run, open)),
  };
}

function submitNewRun() {
  fireEvent.mouseDown(screen.getByLabelText('Тип перевозки'));
  fireEvent.click(screen.getByText('Автомобильная'));
  fireEvent.change(screen.getByLabelText('Номер ТС'), { target: { value: 'T123' } });
  const button = screen.getByRole('button', { name: 'Создать и перейти к поставкам' });
  fireEvent.click(button);
  return button;
}

describe('RunModal', () => {
  afterEach(cleanup);

  it('displays an existing assignment that is no longer eligible without offering it as an option', async () => {
    setup({ ...stored, manager: { id: '98', label: 'Бывший сотрудник' } });
    await screen.findByText('Бывший сотрудник');
    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Менеджер' }));
    const dropdown = () => document.querySelector('.ant-select-dropdown:not(.ant-select-dropdown-hidden)');
    await waitFor(() => expect(dropdown()).toHaveTextContent('Основной менеджер'));
    expect(dropdown()).not.toHaveTextContent('Бывший сотрудник');
  });

  it.each([
    ['Менеджер', 'Основной менеджер', 'Дополнительный менеджер'],
    ['Декларант', 'Основной декларант', 'Дополнительный декларант'],
  ])('does not offer an existing %s twice', async (role, current, extra) => {
    setup(stored);
    const dropdown = () => document.querySelector('.ant-select-dropdown:not(.ant-select-dropdown-hidden)');
    const additional = await screen.findByLabelText(extra);
    fireEvent.mouseDown(additional);
    await waitFor(() => expect(dropdown()).toHaveTextContent(role));
    expect(dropdown()).not.toHaveTextContent(current);
    if (role === 'Декларант') expect(dropdown()).not.toHaveTextContent('Основной менеджер');
    else expect(dropdown()).toHaveTextContent('Основной декларант');
    fireEvent.keyDown(additional, { key: 'Escape', code: 'Escape', keyCode: 27 });
    fireEvent.mouseDown(screen.getByRole('combobox', { name: role }));
    await waitFor(() => expect(dropdown()).toHaveTextContent(current));
    expect(dropdown()).not.toHaveTextContent(role);
    if (role === 'Декларант') expect(dropdown()).not.toHaveTextContent('Основной менеджер');
    else expect(dropdown()).toHaveTextContent('Основной декларант');
  });

  it.each([false, true])('preserves all run fields when saving directly from Shipments (reopen=%s)', async (reopen) => {
    const { update, show } = setup(reopen ? parent : stored, 'shipments');
    if (reopen) {
      show(null, false);
      await waitFor(() => expect(screen.queryByLabelText('Номер ТС')).not.toBeInTheDocument());
      show(stored);
    }
    await screen.findByText('К ТС ещё не добавлены поставки');
    fireEvent.click(await screen.findByRole('button', { name: 'Сохранить' }));
    await waitFor(() => expect(update).toHaveBeenCalledOnce());
    expect(update).toHaveBeenCalledWith('42', {
      transportType: 'rail',
      registrationNumber: 'T123',
      departureCityId: '4',
      managerId: '17',
      declarantId: '18',
      managerIds: ['7'],
      declarantIds: ['8'],
      parentRunIds: ['41'],
    });
  });

  it('keeps the submitted fields locked and sends one creation request', async () => {
    const { create, onClose, onChanged } = setup(null);
    let finish!: () => void;
    create.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = () => resolve(stored);
      }),
    );
    const button = submitNewRun();
    fireEvent.click(button);
    await waitFor(() => expect(create).toHaveBeenCalledOnce());
    expect(screen.getByLabelText('Номер ТС')).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Закрыть' }));
    expect(onClose).not.toHaveBeenCalled();
    await act(async () => finish());
    expect(onChanged).toHaveBeenCalledOnce();
    expect(screen.getByText('ТС №14')).toBeInTheDocument();
  });

  it('ignores a late creation response after switching to another run', async () => {
    const { create, linked, show, onChanged } = setup(null);
    let finish!: () => void;
    create.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = () => resolve(stored);
      }),
    );
    submitNewRun();
    await waitFor(() => expect(create).toHaveBeenCalledOnce());
    show(parent);
    await act(async () => finish());
    expect(screen.getByText('ТС №13')).toBeInTheDocument();
    expect(screen.getByLabelText('Номер ТС')).toHaveValue('C458');
    expect(linked).not.toHaveBeenCalled();
    expect(onChanged).not.toHaveBeenCalled();
  });

  it('reports a refresh failure separately and preserves the newly created record', async () => {
    const { create, update, onChanged } = setup(null);
    onChanged.mockRejectedValueOnce(new Error('offline'));
    submitNewRun();
    await screen.findByText('ТС №14');
    expect(screen.getByRole('alert')).toHaveTextContent(/ТС сохранено.*не удалось обновить/);
    fireEvent.click(await screen.findByRole('button', { name: 'Сохранить' }));
    await waitFor(() =>
      expect(update).toHaveBeenCalledWith('42', expect.objectContaining({ registrationNumber: 'T123' })),
    );
    expect(create).toHaveBeenCalledOnce();
  });
});
