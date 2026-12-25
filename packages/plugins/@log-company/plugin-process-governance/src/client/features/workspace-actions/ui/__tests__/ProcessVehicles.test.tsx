/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { FlowEngine, FlowModel, FlowViewContextProvider } from '@nocobase/flow-engine';
import { it, expect, vi } from 'vitest';
import { Form } from 'antd';
import { VehicleDocuments } from '../../../../shared/ui';
import { ProcessEditor, ProcessForm, ProcessLayout, LogisticsWorkspaceVehicleSectionModel } from '../ProcessVehicles';

it.each([
  { mobile: false, inset: '28px' },
  { mobile: true, inset: '8px' },
])('выравнивает шапку по сетке блоков процесса при isMobileLayout=$mobile', ({ mobile, inset }) => {
  const { context } = new FlowEngine();
  context.defineProperty('themeToken', { value: { marginBlock: 28 } });
  context.defineProperty('isMobileLayout', { value: mobile });
  render(
    <FlowViewContextProvider context={context}>
      <ProcessLayout title="Новый процесс" onBack={vi.fn()} />
    </FlowViewContextProvider>,
  );
  const header = screen.getByRole('navigation', { name: 'Навигация по процессу' });
  expect(header.style.paddingInline).toBe(inset);
  expect(header.style.paddingTop).toBe(inset);
  expect(header).toContainElement(screen.getByRole('button', { name: 'К списку процессов' }));
});

function setup(options: { load?: (uid: string) => Promise<void>; allowCreate?: boolean } = {}) {
  const engine = new FlowEngine();
  const model = engine.createModel({ use: FlowModel });
  const changeTo = vi.fn();
  const open = vi.fn();
  const beforeClose = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  const trip = {
    number: 8,
    runIds: ['302', '301'],
    shipmentCount: 1,
    vehicles: [
      { id: '302', run_number: 43, registration_number: 'B321', shipmentIds: [], sourceIds: ['301'] },
      { id: '301', run_number: 42, registration_number: 'A456', shipmentIds: ['5'], sourceIds: [] },
    ],
  };
  const response = {
    data: { data: [{ id: '301:5', shipment_number: 2 }, { id: '302:0' }], meta: { workspace: { trips: [trip] } } },
  };
  model.context.defineProperty('api', { value: { resource: () => ({ list: async () => response }) } });
  model.context.defineProperty('view', {
    value: { inputArgs: { viewUid: 'lcwsrecordpopup' }, navigation: { changeTo }, beforeClose },
  });
  model.context.defineMethod('aclCheck', async () => options.allowCreate ?? true);
  model.context.defineMethod('openView', open);
  vi.spyOn(engine, 'loadModel').mockResolvedValue(model);
  const heading = engine.createModel({
    use: LogisticsWorkspaceVehicleSectionModel,
    props: { label: 'Основные данные' },
  });
  const args = vi.fn();
  class InlineCreate extends FlowModel {
    render() {
      const view = this.context.view;
      args(view.inputArgs);
      return (
        <Form>
          {heading.render()}
          <input aria-label="Номер ТС" />
          <VehicleDocuments>
            <input aria-label="Документы ТС" />
          </VehicleDocuments>
          <button
            onClick={() => {
              view.inputArgs.onChange({ id: '303' });
              view.close();
            }}
          >
            Создать
          </button>
        </Form>
      );
    }
  }
  engine.registerModels({ InlineCreate });
  const findOne = vi.fn(async ({ uid }: { uid: string }) => {
    await options.load?.(uid);
    return { uid, use: 'InlineCreate' };
  });
  engine.setModelRepository({ findOne } as unknown as NonNullable<FlowEngine['modelRepository']>);
  const editor = (content: React.ReactNode) => (
    <ProcessEditor host={model} runId="301">
      {content}
    </ProcessEditor>
  );
  const page = render(
    editor(
      <ProcessForm>
        <Form>
          {heading.render()}
          <input aria-label="Номер ТС" />
        </Form>
      </ProcessForm>,
    ),
  );
  return { page, editor, open, beforeClose, changeTo, findOne, args, model };
}

it('показывает ТС над основными данными только на вкладке процесса', async () => {
  const { page, editor } = setup();
  expect(await screen.findByText('Процесс №8')).toBeTruthy();
  const vehicle = screen.getByRole('tab', { name: 'A456' });
  expect(screen.queryByText(/ТС №/)).toBeNull();
  expect(screen.queryByText(/2 ТС ·/)).toBeNull();
  const heading = screen.getAllByText('Основные данные').find((item) => !item.closest('[hidden]'));
  if (!heading) throw new Error('В текущем ТС не показаны основные данные');
  expect(vehicle.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  page.rerender(editor(<div>История</div>));
  expect(screen.getByText('Процесс №8')).toBeTruthy();
  expect(screen.queryByText('Добавить ТС')).toBeNull();
  expect(screen.queryByRole('tab', { name: 'A456' })).toBeNull();
});

it('переключает ТС и черновики без новых окон и потери ввода', async () => {
  const { open, changeTo, beforeClose, findOne, args } = setup();
  const number = () => screen.getByRole('textbox', { name: 'Номер ТС' });
  const tab = (name: string) => screen.getByRole('tab', { name });
  await waitFor(() =>
    expect(args).toHaveBeenCalledWith(expect.objectContaining({ workspaceRunId: '302', filterByTk: '302' })),
  );
  await waitFor(() => expect(args).toHaveBeenCalledWith(expect.objectContaining({ workspaceJoinRunId: '301' })));
  const fields = screen.getAllByLabelText('Номер ТС');
  expect(fields).toHaveLength(3);
  expect(screen.queryByRole('tab', { name: 'Новое ТС 1' })).toBeNull();
  fireEvent.change(number(), { target: { value: 'A456' } });
  fireEvent.click(await screen.findByRole('button', { name: 'Добавить ТС' }));
  await screen.findByRole('tab', { name: 'Новое ТС 1' });
  expect(args).toHaveBeenCalledWith(
    expect.objectContaining({
      workspaceJoinRunId: '301',
      workspaceRunId: null,
      filterByTk: null,
      collectionName: 'transport_runs',
    }),
  );
  expect(fields).toContain(number());
  fireEvent.change(number(), { target: { value: 'C123' } });
  fireEvent.click(tab('B321'));
  await screen.findByRole('tab', { name: 'B321' });
  expect(findOne).toHaveBeenCalledWith({ uid: 'lcwsrunform' });
  expect(findOne).toHaveBeenCalledTimes(2);
  expect(fields).toContain(number());
  expect(args).toHaveBeenCalledWith(expect.objectContaining({ workspaceRunId: '302', filterByTk: '302' }));
  fireEvent.click(tab('A456'));
  expect(number()).toHaveValue('A456');
  fireEvent.click(tab('Новое ТС 1'));
  expect(number()).toHaveValue('C123');
  fireEvent.click(screen.getByRole('button', { name: 'Создать' }));
  await waitFor(() => expect(args).toHaveBeenCalledWith(expect.objectContaining({ workspaceRunId: '303' })));
  expect(open).not.toHaveBeenCalled();
  expect(changeTo).not.toHaveBeenCalled();
  expect(beforeClose).not.toHaveBeenCalled();
});

it('убирает только выбранный черновик', async () => {
  setup();
  for (const index of [1, 2]) {
    fireEvent.click(await screen.findByRole('button', { name: 'Добавить ТС' }));
    await waitFor(() =>
      expect(screen.getByRole('tab', { name: 'Новое ТС ' + index })).toHaveAttribute('aria-selected', 'true'),
    );
  }
  fireEvent.click(screen.getByRole('button', { name: 'Убрать черновик' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Убрать' }));
  await waitFor(() => expect(screen.queryByRole('tab', { name: 'Новое ТС 2' })).toBeNull());
  expect(screen.getByRole('tab', { name: 'Новое ТС 1' })).toHaveAttribute('aria-selected', 'true');
});

it('не скрывает заполненную форму, пока новое ТС загружается, и учитывает последний выбор', async () => {
  let finish!: () => void;
  const waiting = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const { args } = setup({
    load: async (uid) => {
      if (uid === 'lcwscreaterun') await waiting;
    },
  });
  const original = screen.getByRole('textbox', { name: 'Номер ТС' });
  fireEvent.change(original, { target: { value: 'Сохранить это значение' } });
  fireEvent.click(await screen.findByRole('button', { name: 'Добавить ТС' }));
  expect(screen.getByRole('status')).toHaveTextContent('Загрузка ТС');
  expect(screen.getByRole('textbox', { name: 'Номер ТС' })).toBe(original);
  fireEvent.click(screen.getByRole('tab', { name: 'A456' }));
  finish();
  await waitFor(() => expect(args).toHaveBeenCalledWith(expect.objectContaining({ workspaceJoinRunId: '301' })));
  expect(screen.getByRole('textbox', { name: 'Номер ТС' })).toHaveValue('Сохранить это значение');
  expect(screen.queryByLabelText('Документы ТС')).toBeNull();
  fireEvent.click(screen.getByRole('tab', { name: 'Новое ТС 1' }));
  const files = await screen.findByRole('textbox', { name: 'Документы ТС' });
  fireEvent.click(screen.getByRole('tab', { name: 'A456' }));
  expect(screen.getByLabelText('Документы ТС')).toBe(files);
});

it('не готовит создание без прав и позволяет повторить неудачную загрузку ТС', async () => {
  const load = vi.fn().mockRejectedValueOnce(new Error('Ошибка загрузки')).mockResolvedValue(undefined);
  const { findOne } = setup({ load, allowCreate: false });
  fireEvent.click(await screen.findByRole('tab', { name: 'B321' }));
  const retry = await screen.findByRole('button', { name: 'Повторить' });
  expect(screen.queryByRole('button', { name: 'Добавить ТС' })).toBeNull();
  expect(findOne).toHaveBeenCalledTimes(1);
  fireEvent.click(retry);
  expect(await screen.findByRole('textbox', { name: 'Номер ТС' })).toBeVisible();
  expect(findOne).toHaveBeenCalledTimes(2);
  expect(screen.getByRole('tab', { name: 'B321' })).toHaveAttribute('aria-selected', 'true');
});
