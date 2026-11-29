/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React from 'react';
import { App } from 'antd';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { FilterTemplatesToolbar } from '../FilterTemplatesToolbar';
import { TableTemplatesButton } from '../TableTemplatesButton';
import { FilterTemplatesController } from '../../model/FilterTemplatesController';
import type { TableTemplateHost } from '../../model/TableTemplateHost';
import type {
  FilterTemplate,
  FilterTemplateInput,
  FilterTemplateList,
  FilterTemplateOperation,
  TableTemplateSnapshot,
} from '../../../../../shared/filterTemplates';
import { emptyFilter } from '../../../../../shared/filterTemplates';

const columns = { version: 1 as const, columnOrder: ['first'], hiddenColumnUids: [], columnWidths: { first: 210 } };
const template: FilterTemplate = {
  id: 'template',
  name: 'Мой шаблон',
  filter: emptyFilter(),
  columnSettings: columns,
  revision: 1,
};

function fixture(data: FilterTemplateList = { templates: [], schemaSignature: 'signature' }) {
  const request = vi.fn(
    async (operation: FilterTemplateOperation, input: FilterTemplateInput): Promise<FilterTemplateList> => {
      if (operation === 'create')
        return {
          ...data,
          templates: [
            {
              ...template,
              name: input.name || '',
              filter: input.filter || emptyFilter(),
              columnSettings: input.columnSettings || columns,
            },
          ],
        };
      return data;
    },
  );
  const capture = vi
    .fn<[], Promise<TableTemplateSnapshot>>()
    .mockResolvedValue({ filter: emptyFilter(), columnSettings: columns });
  const apply = vi.fn().mockResolvedValue(true);
  const model: TableTemplateHost = {
    templates: new FilterTemplatesController({ request }),
    getPersonalizationIdentity: () => ({ tableUid: 'table', referencePath: [] }),
    getPersonalizationOwner: () => 'user',
    captureTemplateSnapshot: capture,
    applyTableTemplate: apply,
    isTemplateOperationBlocked: () => false,
  };
  const user = userEvent.setup();
  render(
    <App>
      <FilterTemplatesToolbar model={model} isOpen />
    </App>,
  );
  return { model, request, user, capture, apply };
}

describe('personal table template controls', () => {
  it('resets columns even when no template is already selected', async () => {
    const { user, apply } = fixture();
    await screen.findByText('Сохранённых шаблонов пока нет');
    const reset = screen.getByRole('button', { name: 'Вернуть вид по умолчанию' });
    expect(screen.getByRole('region', { name: 'Активный вид таблицы' })).not.toContainElement(reset);
    await user.click(reset);
    await waitFor(() => expect(apply).toHaveBeenCalledWith(undefined));
    expect(
      await within(screen.getByRole('region', { name: 'Активный вид таблицы' })).findByText('Вид по умолчанию'),
    ).toBeInTheDocument();
  });
  it('saves filter and complete columns without any visibility options', async () => {
    const { user, request } = fixture();
    await screen.findByText('Сохранённых шаблонов пока нет');
    expect(screen.queryByRole('button', { name: 'Сохранить как новый' })).toBeNull();
    await user.type(screen.getByLabelText('Название шаблона'), 'Новый');
    expect(screen.queryByText('Доступность')).toBeNull();
    expect(screen.queryByText('Общие шаблоны')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Сохранить текущий вид' }));
    await screen.findByRole('button', { name: 'Обновить шаблон' });
    expect(request).toHaveBeenCalledWith('create', {
      identity: { tableUid: 'table', referencePath: [] },
      name: 'Новый',
      filter: emptyFilter(),
      columnSettings: columns,
      schemaSignature: 'signature',
    });
  });

  it('updates conditions and columns only after an explicit action', async () => {
    const { user, request, capture } = fixture({ templates: [template], schemaSignature: 'signature' });
    await user.click(await screen.findByRole('button', { name: template.name }));
    const activeView = screen.getByRole('region', { name: 'Активный вид таблицы' });
    expect(await within(activeView).findByText(template.name)).toBeInTheDocument();
    const snapshot: TableTemplateSnapshot = {
      filter: { logic: '$or', items: [{ path: 'first', operator: '$eq', value: 42 }] },
      columnSettings: { ...columns, columnWidths: { first: 330 } },
    };
    capture.mockResolvedValue(snapshot);
    expect(request.mock.calls.filter(([operation]) => operation === 'update')).toHaveLength(0);
    await user.click(within(activeView).getByRole('button', { name: 'Обновить шаблон' }));
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith(
        'update',
        expect.objectContaining({ id: template.id, revision: 1, ...snapshot }),
      ),
    );
  });

  it('keeps the form and name after a save failure', async () => {
    const { user, request } = fixture();
    await screen.findByText('Сохранённых шаблонов пока нет');
    await user.type(screen.getByLabelText('Название шаблона'), 'Не терять');
    request.mockRejectedValueOnce(new Error('offline'));
    await user.click(screen.getByRole('button', { name: 'Сохранить текущий вид' }));
    await screen.findByRole('alert');
    expect(screen.getByLabelText('Название шаблона')).toHaveValue('Не терять');
    expect(screen.getByRole('button', { name: 'Сохранить текущий вид' })).not.toBeDisabled();
  });

  it('shows nine presets per page and can apply a preset on the next page', async () => {
    const templates = Array.from({ length: 18 }, (_, index) => ({
      ...template,
      id: String(index + 1),
      name: `Вид ${index + 1}`,
    }));
    const { user, apply } = fixture({ templates, schemaSignature: 'signature' });
    await screen.findByRole('button', { name: 'Вид 9' });
    const list = screen.getByRole('group', { name: 'Список шаблонов' });
    expect(within(list).getAllByRole('button')).toHaveLength(9);
    expect(screen.queryByRole('button', { name: 'Вид 10' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Следующая страница шаблонов' }));
    expect(screen.queryByRole('button', { name: 'Вид 1' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Вид 18' }));
    expect(within(list).getAllByRole('button')).toHaveLength(9);
    expect(apply).toHaveBeenCalledWith(templates[17]);
  });

  it('shows the distinguishing parts of similar status templates under their shared label', async () => {
    const names = ['Выпуск с ДП (подготовка ответа)', 'Выпуск с ДП (отправка ответа в ТО)'];
    fixture({
      templates: names.map((name, index) => ({ ...template, id: String(index), name })),
      schemaSignature: 'signature',
    });
    const first = await screen.findByRole('button', { name: names[0] });
    expect(within(first).getByText('Выпуск с ДП')).toBeInTheDocument();
    expect(within(first).getByText('Подготовка ответа')).toBeInTheDocument();
    expect(
      within(screen.getByRole('button', { name: names[1] })).getByText('Отправка ответа в ТО'),
    ).toBeInTheDocument();
  });

  it('saves under an existing name using its revision and the current search', async () => {
    const { user, capture, request } = fixture({ templates: [template], schemaSignature: 'signature' });
    capture.mockResolvedValue({ filter: emptyFilter(), columnSettings: columns, searchTerm: 'Инвойс 42' });
    await screen.findByRole('button', { name: template.name });
    await user.type(screen.getByLabelText('Название шаблона'), template.name);
    await user.click(screen.getByRole('button', { name: 'Сохранить текущий вид' }));
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith(
        'update',
        expect.objectContaining({
          id: template.id,
          revision: template.revision,
          searchTerm: 'Инвойс 42',
        }),
      ),
    );
    expect(request.mock.calls.some(([operation]) => operation === 'create')).toBe(false);
  });

  it('loads the personal list when the table toolbar button opens the panel', async () => {
    const request = vi.fn().mockResolvedValue({ templates: [template], schemaSignature: 'signature' });
    const identity = { tableUid: 'table', referencePath: [] };
    const model: TableTemplateHost = {
      templates: new FilterTemplatesController({ request }),
      getPersonalizationIdentity: () => identity,
      getPersonalizationOwner: () => 'user',
      captureTemplateSnapshot: vi.fn(),
      applyTableTemplate: vi.fn(),
      isTemplateOperationBlocked: () => false,
    };
    render(
      <App>
        <TableTemplatesButton model={model} />
      </App>,
    );
    expect(request).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Шаблоны' }));
    expect(await screen.findByRole('button', { name: template.name })).toBeEnabled();
    expect(request).toHaveBeenCalledWith('list', { identity });
  });
});
