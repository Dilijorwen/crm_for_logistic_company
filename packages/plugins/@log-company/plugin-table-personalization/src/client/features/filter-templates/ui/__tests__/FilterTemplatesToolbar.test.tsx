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
  SavedFilter,
} from '../../../../../shared/filterTemplates';
import { emptyFilter } from '../../../../../shared/filterTemplates';

vi.mock('../TemplateFilterEditor', () => ({
  TemplateFilterEditor: ({ onChange, disabled }: { onChange: (value: SavedFilter) => void; disabled: boolean }) => (
    <>
      <button disabled={disabled} onClick={() => onChange(draft)}>
        Добавить условие
      </button>
      <button
        disabled={disabled}
        onClick={() => onChange({ logic: '$and', items: [{ path: 'first', operator: '$eq' }] })}
      >
        Неполное условие
      </button>
    </>
  ),
}));

const draft: SavedFilter = { logic: '$or', items: [{ path: 'first', operator: '$eq', value: 42 }] };
const columns = { version: 1 as const, columnOrder: ['first'], hiddenColumnUids: [], columnWidths: { first: 210 } };
const template: FilterTemplate = {
  id: 'template',
  name: 'Мой шаблон',
  filter: emptyFilter(),
  columnSettings: columns,
  revision: 1,
};

async function fixture(data: FilterTemplateList = { templates: [], schemaSignature: 'signature' }, open = true) {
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
      if (operation === 'rename') return { ...data, templates: [{ ...template, name: input.name || '', revision: 2 }] };
      if (operation === 'delete') return { ...data, templates: [] };
      return data;
    },
  );
  let applied = emptyFilter();
  const capture = vi.fn(async (filter = applied) => ({ filter, columnSettings: columns, searchTerm: 'Инвойс 42' }));
  const apply = vi.fn(async (preset?: FilterTemplate) => {
    applied = preset?.filter ?? emptyFilter();
    return true;
  });
  const preview = vi.fn().mockResolvedValue(undefined);
  const applyFilter = vi.fn(async (filter: SavedFilter) => {
    applied = filter;
    return true;
  });
  const model: TableTemplateHost = {
    templates: new FilterTemplatesController({ request }),
    getPersonalizationIdentity: () => ({ tableUid: 'table', referencePath: [] }),
    getPersonalizationOwner: () => 'user',
    getTemplateFilterModel: vi.fn(),
    getAppliedFilter: () => applied,
    hasTemplateViewChanges: () => false,
    previewTemplateFilter: preview,
    applyTemplateFilter: applyFilter,
    captureTemplateSnapshot: capture,
    applyTableTemplate: apply,
    isTemplateOperationBlocked: () => false,
  };
  const user = userEvent.setup();
  render(
    <App>
      <TableTemplatesButton model={model} />
      <FilterTemplatesToolbar model={model} />
    </App>,
  );
  if (open) await user.click(screen.getByRole('button', { name: 'Фильтр' }));
  return { model, request, user, capture, apply, preview, applyFilter };
}

describe('personal table template controls', () => {
  it('resets columns even when no template is already selected', async () => {
    const { user, apply } = await fixture();
    await screen.findByText('Сохранённых шаблонов пока нет');
    const reset = screen.getByRole('button', { name: 'Вернуть вид по умолчанию' });
    expect(screen.getByRole('region', { name: 'Фильтр и шаблоны' })).toContainElement(reset);
    await user.click(reset);
    await waitFor(() => expect(apply).toHaveBeenCalledWith(undefined));
    expect(screen.getByLabelText('Название шаблона')).toHaveValue('');
  });
  it('uses the draft conditions for both creation and application', async () => {
    const { user, request, applyFilter } = await fixture();
    await screen.findByText('Сохранённых шаблонов пока нет');
    expect(screen.queryByRole('button', { name: 'Сохранить как новый' })).toBeNull();
    await user.click(screen.getByText('Добавить условие'));
    await user.type(screen.getByLabelText('Название шаблона'), 'Новый');
    await user.click(screen.getByRole('button', { name: 'Сохранить и применить' }));
    await waitFor(() => expect(applyFilter).toHaveBeenCalledWith(draft));
    expect(screen.queryByRole('region', { name: 'Фильтр и шаблоны' })).toBeNull();
    expect(request).toHaveBeenCalledWith('create', {
      identity: { tableUid: 'table', referencePath: [] },
      name: 'Новый',
      filter: draft,
      searchTerm: 'Инвойс 42',
      columnSettings: columns,
      schemaSignature: 'signature',
    });
  });
  it('applies without saving or changing columns when no name is entered', async () => {
    const { user, request, capture, apply, applyFilter } = await fixture();
    expect(screen.getByLabelText('Название шаблона')).toHaveAttribute('placeholder', 'Например, очередь декларанта');
    expect(screen.queryByText('необязательно')).toBeNull();
    await user.click(screen.getByText('Неполное условие'));
    expect(screen.getByRole('button', { name: 'Применить' })).toBeDisabled();
    await user.click(screen.getByText('Добавить условие'));
    await user.click(screen.getByRole('button', { name: 'Применить' }));
    await waitFor(() => expect(applyFilter).toHaveBeenCalledWith(draft));
    expect(apply).not.toHaveBeenCalled();
    expect(capture).not.toHaveBeenCalled();
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('cancels the live preview from either close control without persisting the draft', async () => {
    const { user, preview, request, applyFilter } = await fixture();
    await user.click(screen.getByText('Добавить условие'));
    await waitFor(() => expect(preview).toHaveBeenCalledWith(draft));
    await user.click(screen.getByRole('button', { name: 'Закрыть фильтр без применения' }));
    expect(preview).toHaveBeenLastCalledWith();
    expect(request).toHaveBeenCalledTimes(1);
    expect(applyFilter).not.toHaveBeenCalled();
    const button = screen.getByRole('button', { name: 'Фильтр' });
    await user.click(button);
    expect(screen.queryByText('Предпросмотр')).toBeNull();
    await user.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'false');
  });

  it('updates conditions and columns only after an explicit action', async () => {
    const { user, request, capture } = await fixture({ templates: [template], schemaSignature: 'signature' });
    await user.click(await screen.findByRole('button', { name: template.name }));
    expect(screen.getByLabelText('Название шаблона')).toHaveValue(template.name);
    expect(screen.getByRole('button', { name: 'Применить' })).toBeEnabled();
    const snapshot = {
      filter: draft,
      searchTerm: 'Инвойс',
      columnSettings: { ...columns, columnWidths: { first: 330 } },
    };
    capture.mockResolvedValue(snapshot);
    await user.click(screen.getByText('Добавить условие'));
    expect(request.mock.calls.filter(([operation]) => operation === 'update')).toHaveLength(0);
    await user.click(screen.getByRole('button', { name: 'Обновить и применить' }));
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith(
        'update',
        expect.objectContaining({ id: template.id, revision: 1, ...snapshot }),
      ),
    );
  });

  it('keeps the form and name after a save failure', async () => {
    const { user, request } = await fixture();
    await screen.findByText('Сохранённых шаблонов пока нет');
    await user.type(screen.getByLabelText('Название шаблона'), 'Не терять');
    request.mockRejectedValueOnce(new Error('offline'));
    await user.click(screen.getByRole('button', { name: 'Сохранить и применить' }));
    await screen.findByRole('alert');
    expect(screen.getByLabelText('Название шаблона')).toHaveValue('Не терять');
    expect(screen.getByRole('button', { name: 'Сохранить и применить' })).not.toBeDisabled();
  });

  it.each([
    { ...template, revision: 2, filter: draft },
    { ...template, id: 'replacement', filter: draft },
  ])('protects the applied version on reopening until the user selects $id revision $revision', async (latest) => {
    const data = { templates: [template], schemaSignature: 'signature' };
    const { user, request, applyFilter } = await fixture(data);
    await user.click(await screen.findByRole('button', { name: template.name }));
    await user.click(screen.getByRole('button', { name: 'Закрыть фильтр без применения' }));
    request.mockResolvedValue({ ...data, templates: [latest] });
    await user.click(screen.getByRole('button', { name: 'Фильтр' }));
    await screen.findByText(/Шаблон изменён или удалён/);
    await user.click(screen.getByText('Добавить условие'));
    expect(screen.getByRole('button', { name: 'Обновить и применить' })).toBeDisabled();
    await user.type(screen.getByLabelText('Название шаблона'), '{enter}');
    expect(request.mock.calls.map(([operation]) => operation)).toEqual(['list', 'list']);
    expect(applyFilter).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: latest.name }));
    expect(screen.queryByText(/Шаблон изменён или удалён/)).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Очистить' }));
    await user.click(screen.getByRole('button', { name: 'Обновить и применить' }));
    expect(request).toHaveBeenLastCalledWith(
      'update',
      expect.objectContaining({ id: latest.id, revision: latest.revision, filter: emptyFilter() }),
    );
  });

  it('keeps a named draft after a conflict without automatically accepting a newer revision', async () => {
    const { user, request, applyFilter } = await fixture({ templates: [template], schemaSignature: 'signature' });
    await user.type(screen.getByLabelText('Название шаблона'), template.name);
    await user.click(screen.getByText('Добавить условие'));
    request.mockRejectedValueOnce({ response: { status: 409, data: { errors: [{ message: 'Шаблон уже изменён' }] } } });
    await user.click(screen.getByRole('button', { name: 'Обновить и применить' }));
    await screen.findByText('Шаблон уже изменён');
    request.mockResolvedValueOnce({ templates: [{ ...template, revision: 2 }], schemaSignature: 'signature' });
    await user.click(screen.getByText('Обновить список'));
    expect(screen.getByRole('button', { name: 'Обновить и применить' })).toBeDisabled();
    expect(screen.getByLabelText('Название шаблона')).toHaveValue(template.name);
    await user.clear(screen.getByLabelText('Название шаблона'));
    await user.click(screen.getByRole('button', { name: 'Применить' }));
    expect(applyFilter).toHaveBeenCalledWith(draft);
    expect(request.mock.calls.map(([operation]) => operation)).toEqual(['list', 'update', 'list']);
  });

  it('lets the user apply a one-off filter when the previously selected template list fails to load', async () => {
    const { user, request, applyFilter, capture } = await fixture({
      templates: [template],
      schemaSignature: 'signature',
    });
    await user.click(await screen.findByRole('button', { name: template.name }));
    await user.click(screen.getByRole('button', { name: 'Закрыть фильтр без применения' }));
    request.mockRejectedValueOnce(new Error('offline'));
    await user.click(screen.getByRole('button', { name: 'Фильтр' }));
    await screen.findByRole('alert');
    expect(screen.getByLabelText('Название шаблона')).toHaveValue('');
    await user.click(screen.getByText('Добавить условие'));
    await user.click(screen.getByRole('button', { name: 'Применить' }));
    expect(applyFilter).toHaveBeenCalledWith(draft);
    expect(capture).not.toHaveBeenCalled();
    expect(request.mock.calls.map(([operation]) => operation)).toEqual(['list', 'list']);
  });

  it('leaves rename mode if the selected template disappears on reload', async () => {
    const { user, request } = await fixture({ templates: [template], schemaSignature: 'signature' });
    await user.click(await screen.findByRole('button', { name: template.name }));
    await user.click(screen.getByText('Переименовать'));
    await user.type(screen.getByLabelText('Новое название'), ' 2');
    request.mockRejectedValueOnce(new Error('deleted'));
    await user.click(screen.getByText('Сохранить название'));
    request.mockResolvedValueOnce({ templates: [], schemaSignature: 'signature' });
    await user.click(await screen.findByText('Обновить список'));
    await screen.findByText('Сохранённых шаблонов пока нет');
    expect(screen.queryByLabelText('Новое название')).toBeNull();
    expect(screen.getByText('Добавить условие')).toBeEnabled();
    expect(screen.getByLabelText('Название шаблона')).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Сохранить и применить' })).toBeDisabled();
    await user.clear(screen.getByLabelText('Название шаблона'));
    expect(screen.getByRole('button', { name: 'Применить' })).toBeEnabled();
  });

  it('shows nine presets per page and can apply a preset on the next page', async () => {
    const templates = Array.from({ length: 18 }, (_, index) => ({
      ...template,
      id: String(index + 1),
      name: `Вид ${index + 1}`,
    }));
    const { user, apply } = await fixture({ templates, schemaSignature: 'signature' });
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
    await fixture({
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
    const { user, capture, request } = await fixture({ templates: [template], schemaSignature: 'signature' });
    capture.mockResolvedValue({ filter: emptyFilter(), columnSettings: columns, searchTerm: 'Инвойс 42' });
    await screen.findByRole('button', { name: template.name });
    await user.type(screen.getByLabelText('Название шаблона'), template.name);
    await user.click(screen.getByRole('button', { name: 'Обновить и применить' }));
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

  it('loads the personal list only when opening the inline panel', async () => {
    const { request, user } = await fixture({ templates: [template], schemaSignature: 'signature' }, false);
    expect(request).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Фильтр' }));
    expect(await screen.findByRole('button', { name: template.name })).toBeEnabled();
    expect(request).toHaveBeenCalledWith('list', { identity: { tableUid: 'table', referencePath: [] } });
  });

  it('renames and deletes the personal template without replacing the current view', async () => {
    const { request, user, capture, apply } = await fixture({ templates: [template], schemaSignature: 'signature' });
    await user.click(await screen.findByRole('button', { name: template.name }));
    await user.click(screen.getByText('Переименовать'));
    await user.clear(screen.getByLabelText('Новое название'));
    await user.type(screen.getByLabelText('Новое название'), 'Очередь');
    await user.click(screen.getByText('Сохранить название'));
    await screen.findByRole('button', { name: 'Очередь' });
    expect(screen.getByLabelText('Название шаблона')).toHaveValue('Очередь');
    await user.click(screen.getByText('Удалить'));
    await user.click(within(await screen.findByRole('tooltip')).getByText('Удалить'));
    await screen.findByText('Сохранённых шаблонов пока нет');
    expect(request).toHaveBeenCalledWith('delete', expect.objectContaining({ id: template.id, revision: 2 }));
    expect(apply).toHaveBeenCalledOnce();
    expect(capture).not.toHaveBeenCalled();
  });
});
