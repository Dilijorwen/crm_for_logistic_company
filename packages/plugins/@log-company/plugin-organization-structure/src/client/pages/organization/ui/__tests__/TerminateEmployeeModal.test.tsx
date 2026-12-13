/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { act, fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { expect, it, vi } from 'vitest';
import { TerminateEmployeeModal } from '../TerminateEmployeeModal';

vi.mock('../../../../shared/lib', () => ({ useOrganizationTranslation: () => ({ t: (key: string) => key }) }));

const group = { chatId: '10', title: 'Отдел', candidates: [{ memberId: '21', name: 'Иван' }] };

async function fixture(groups: (typeof group)[]) {
  const onSubmit = vi.fn().mockResolvedValue(undefined);
  const service = { getChatOwnershipTransfers: vi.fn().mockResolvedValue(groups) };
  await act(async () => {
    render(
      <TerminateEmployeeModal
        employee={{ id: '2', nickname: 'Увольняемый' }}
        service={service}
        onSubmit={onSubmit}
        onClose={vi.fn()}
      />,
    );
  });
  expect(service.getChatOwnershipTransfers).toHaveBeenCalledWith('2');
  const submit = screen.getByRole('button', { name: 'employees.terminate' });
  return { submit, onSubmit };
}

it('requires a separate explicit successor for every group even if there is just one candidate', async () => {
  const { submit, onSubmit } = await fixture([
    group,
    { chatId: '11', title: 'Документы', candidates: [{ memberId: '22', name: 'Олег' }] },
  ]);
  expect(submit).toBeDisabled();
  const selectors = screen.getAllByRole('combobox');
  fireEvent.mouseDown(selectors[0]);
  fireEvent.click(screen.getByText('Иван'));
  expect(submit).toBeDisabled();
  fireEvent.mouseDown(selectors[1]);
  fireEvent.click(screen.getByText('Олег'));
  expect(submit).toBeEnabled();
  await act(async () => {
    fireEvent.click(submit);
  });
  expect(onSubmit).toHaveBeenCalledWith([
    { chatId: '10', memberId: '21' },
    { chatId: '11', memberId: '22' },
  ]);
});

it('blocks dismissal when no other active member is available', async () => {
  const { submit, onSubmit } = await fixture([{ ...group, candidates: [] }]);
  expect(screen.getByRole('alert')).toHaveTextContent(/добавьте.*участника/i);
  expect(submit).toBeDisabled();
  fireEvent.click(submit);
  expect(onSubmit).not.toHaveBeenCalled();
});

it('retains the original confirmation for a user with no groups to transfer', async () => {
  const { submit, onSubmit } = await fixture([]);
  await act(async () => {
    fireEvent.click(submit);
  });
  expect(onSubmit).toHaveBeenCalledWith([]);
});
