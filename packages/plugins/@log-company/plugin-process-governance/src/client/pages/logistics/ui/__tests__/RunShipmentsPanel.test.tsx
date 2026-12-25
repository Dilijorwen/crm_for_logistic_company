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
import { LogisticsService, normalizeShipment } from '../../api/LogisticsService';
import { RunShipmentsPanel } from '../RunShipmentsPanel';

const first = normalizeShipment({ id: '11', shipment_number: 101, status: 'queue' });
const second = normalizeShipment({ id: '22', shipment_number: 102, status: 'queue' });
const created = normalizeShipment({ id: '33', shipment_number: 103, status: 'queue' });

function setup(canManageLinks = true, canCreateShipment = true) {
  const service = new LogisticsService({ resource: vi.fn() } as unknown as APIClient);
  const linked = vi
    .spyOn(service, 'getRunShipments')
    .mockImplementation(async (runId) => (runId === 'run-a' ? [first] : [second]));
  const available = vi.spyOn(service, 'getAvailableShipments').mockResolvedValue([first, second]);
  const create = vi.spyOn(service, 'createShipment').mockResolvedValue(created);
  const attach = vi.spyOn(service, 'attachShipments').mockResolvedValue(undefined);
  const remove = vi.spyOn(service, 'deleteShipment');
  const onChanged = vi.fn().mockResolvedValue(undefined);
  const panel = (runId: string, links = canManageLinks, creation = canCreateShipment) => (
    <App>
      <RunShipmentsPanel
        runId={runId}
        service={service}
        canCreateShipment={creation}
        canManageLinks={links}
        canUpdateShipment={() => false}
        onChanged={onChanged}
        referenceData={{
          chineseClients: [{ id: '1', label: 'Клиент' }],
          companies: [{ id: '2', label: 'Компания' }],
          contracts: [],
          customsWarehouses: [],
          departureCities: [],
          users: [],
          declarants: [],
        }}
      />
    </App>
  );
  const view = render(panel('run-a'));
  const setPermissions = (links: boolean, creation: boolean) => view.rerender(panel('run-a', links, creation));
  return {
    linked,
    available,
    create,
    attach,
    remove,
    onChanged,
    setPermissions,
    switchRun: (id: string) => view.rerender(panel(id)),
  };
}

async function createShipment() {
  fireEvent.click(await screen.findByRole('button', { name: /Создать поставку$/ }));
  fireEvent.mouseDown(screen.getByLabelText('Китайские клиенты'));
  fireEvent.click(await screen.findByText('Клиент'));
  fireEvent.mouseDown(screen.getByLabelText('Наша компания'));
  fireEvent.click(await screen.findByText('Компания'));
  fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
}

describe('RunShipmentsPanel', () => {
  afterEach(cleanup);

  it.each([
    [true, false],
    [false, true],
    [false, false],
  ])('requires both link management and creation permissions (%s, %s)', async (links, creation) => {
    const { available } = setup(links, creation);
    await screen.findByText('№101');
    expect(screen.queryByRole('button', { name: /Создать поставку$/ })).not.toBeInTheDocument();
    expect(screen.getAllByRole('columnheader', { name: 'Номер поставки' })).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Редактировать' })).toBeDisabled();
    if (!links) {
      expect(screen.getByRole('combobox')).toBeDisabled();
      expect(available).not.toHaveBeenCalled();
    }
  });

  it('does not attach a new shipment after permission to manage links was withdrawn', async () => {
    const { attach, create, setPermissions } = setup();
    let finish!: () => void;
    create.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = () => resolve(created);
      }),
    );
    await createShipment();
    await waitFor(() => expect(create).toHaveBeenCalledOnce());
    setPermissions(false, true);
    await act(async () => finish());
    expect(attach).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByText(/Поставка №103 создана/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Добавить$/ })).toBeDisabled();
  });

  it('retries attaching a newly created shipment through Add without creating or deleting another record', async () => {
    const { attach, create, remove, linked, onChanged } = setup();
    attach.mockRejectedValueOnce({ response: { data: { message: 'Не удалось сохранить связь' } } });
    await createShipment();
    await screen.findByText(/Не удалось сохранить связь/);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByText('№103')).toBeInTheDocument();
    expect(attach).toHaveBeenCalledWith('run-a', ['33']);
    expect(onChanged).not.toHaveBeenCalled();
    linked.mockResolvedValue([first, created]);
    fireEvent.click(screen.getByRole('button', { name: /Добавить$/ }));
    await waitFor(() => expect(onChanged).toHaveBeenCalledOnce());
    expect(attach).toHaveBeenCalledTimes(2);
    expect(attach).toHaveBeenLastCalledWith('run-a', ['33']);
    expect(create).toHaveBeenCalledOnce();
    expect(remove).not.toHaveBeenCalled();
    expect(screen.queryByText(/Не удалось сохранить связь/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Добавить$/ })).toBeDisabled();
  });

  it('keeps a successful link when the workspace refresh fails', async () => {
    const { attach, create, onChanged } = setup();
    onChanged.mockRejectedValueOnce(new Error('offline'));
    await createShipment();
    await screen.findByText(/не удалось обновить/i);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Добавить$/ })).toBeDisabled();
    expect(create).toHaveBeenCalledOnce();
    expect(attach).toHaveBeenCalledOnce();
  });

  it('does not transfer the selection or late list results between runs', async () => {
    const { linked, switchRun } = setup();
    await screen.findByText('№101');
    fireEvent.mouseDown(screen.getByRole('combobox'));
    fireEvent.click(await screen.findByText('№102'));
    expect(screen.getByRole('button', { name: /Добавить$/ })).toBeEnabled();
    let finish!: () => void;
    linked.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = () => resolve([created]);
      }),
    );
    switchRun('run-c');
    switchRun('run-b');
    await screen.findByRole('cell', { name: '№102' });
    expect(screen.getByRole('button', { name: /Добавить$/ })).toBeDisabled();
    await act(async () => finish());
    expect(screen.queryByText('№103')).not.toBeInTheDocument();
    expect(screen.getByRole('cell', { name: '№102' })).toBeInTheDocument();
  });

  it('ignores a late attach failure after switching runs', async () => {
    const { attach, switchRun } = setup();
    let fail!: () => void;
    attach.mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        fail = () => reject(new Error('offline'));
      }),
    );
    await createShipment();
    await waitFor(() => expect(attach).toHaveBeenCalledOnce());
    switchRun('run-b');
    await screen.findByRole('cell', { name: '№102' });
    await act(async () => fail());
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByText(/№103/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Добавить$/ })).toBeDisabled();
  });
});
