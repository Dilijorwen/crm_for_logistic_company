/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { APIClient } from '@nocobase/client';
import { App, Button } from 'antd';
import React from 'react';
import { expect, it, vi } from 'vitest';
import { confirmWorkspaceDeletion } from '../confirmWorkspaceDeletion';

it('показывает проверенные последствия и отправляет тот же выбор только после подтверждения', async () => {
  const request = vi.fn().mockResolvedValue({
    data: {
      data: {
        runs: [{ id: '4', number: '14' }],
        shipments: [],
        standaloneShipments: [{ id: '6', number: '26' }],
        affectedRuns: [],
        emptiedRuns: [],
        revision: 'checked',
      },
    },
  });
  const client = { request } as unknown as APIClient;
  const selection = { runIds: ['4'], shipmentIds: [] };
  const finished = vi.fn();
  function Trigger() {
    const { modal } = App.useApp();
    return (
      <Button onClick={() => confirmWorkspaceDeletion(client, modal, selection).then(finished)}>Удалить рейс</Button>
    );
  }
  render(
    <App>
      <Trigger />
    </App>,
  );

  const trigger = screen.getByRole('button', { name: 'Удалить рейс' });
  fireEvent.click(trigger);
  let confirmation = await screen.findByRole('dialog');
  expect(within(confirmation).getByText(/Поставки, которые останутся без рейса.*№26/)).toBeInTheDocument();
  expect(request.mock.calls.map(([options]) => options.url)).toEqual(['logisticsWorkspace:previewDeletion']);
  fireEvent.click(within(confirmation).getByRole('button', { name: 'Вернуться к выбору' }));
  await waitFor(() => expect(finished).toHaveBeenCalledWith(false));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

  fireEvent.click(trigger);
  confirmation = await screen.findByRole('dialog');
  fireEvent.click(within(confirmation).getByRole('button', { name: 'Удалить выбранное' }));
  await waitFor(() => expect(finished).toHaveBeenCalledWith(true));
  expect(request).toHaveBeenLastCalledWith(
    expect.objectContaining({
      url: 'logisticsWorkspace:destroySelection',
      data: { ...selection, expectedRevision: 'checked' },
    }),
  );
});
