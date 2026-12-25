/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

// @vitest-environment jsdom

import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { DocumentAccessRule } from '../../../../../contracts/processDocuments';
import { buildJournal, sectionId } from '../../model/permissionJournal';
import { vedKey } from '../../model/vedJournal';
import type { Recipient } from '../../model/permissionMatrix';
import { AccessRuleJournal } from '../AccessRuleJournal';

vi.mock('@nocobase/client', () => ({ css: () => 'journal' }));
beforeEach(() => {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: (query: string) => ({ matches: false, media: query, addListener: vi.fn(), removeListener: vi.fn() }),
  });
});

const manager: DocumentAccessRule = {
  kind: 'role',
  subject: '7',
  rights: { read: true, write: false, download: true },
};
const employee: DocumentAccessRule = { kind: 'user', subject: '7', rights: { read: true } };
const props = () => ({
  journal: buildJournal({
    companies: [{ id: '4', title: 'Нептун' }],
    sections: [
      { companyId: null, section: 'contracts', rules: [manager, employee] },
      { companyId: null, section: 'requests', rules: [manager] },
      { companyId: '4', section: 'contracts', rules: [{ ...manager, rights: { read: false } }] },
      { companyId: null, section: 'ved', rules: [{ kind: 'role', subject: 'driver', rights: { read: true } }] },
    ],
    patterns: [],
    folders: [],
  }),
  editor: {
    recipients: new Map<string, Recipient>([
      ['role:7', { kind: 'role', subject: '7', title: 'Менеджер', roles: ['7'] }],
      ['user:7', { kind: 'user', subject: '7', title: 'Мария', roles: [] }],
      ['role:driver', { kind: 'role', subject: 'driver', title: 'Водитель', roles: ['driver'] }],
    ]),
    area: 'companies' as const,
    filter: 'global',
    selection: undefined,
    setFilter: vi.fn(),
    drafts: {},
    saving: false,
    select: vi.fn(),
    add: vi.fn(),
  },
});

it('группирует правила по получателю и сохраняет раздельные строки для роли и сотрудника с одинаковым ID', () => {
  const { editor, journal } = props();
  render(<AccessRuleJournal journal={journal} editor={editor} />);
  const table = within(screen.getByRole('table', { name: 'Правила доступа' }));
  expect(table.getAllByRole('row')).toHaveLength(3);
  expect(table.queryByText('Водитель')).not.toBeInTheDocument();
  expect(table.getByText('Мария')).toBeInTheDocument();
  const toggle = table.getByRole('button', { name: 'Все правила · Менеджер' });
  fireEvent.click(toggle);
  expect(toggle).toHaveAttribute('aria-expanded', 'true');
  expect(table.getByText('Просмотр, Скачивание')).toBeInTheDocument();
  fireEvent.click(table.getByRole('button', { name: 'По запросу' }));
  expect(editor.select).toHaveBeenCalledWith(
    expect.objectContaining({ who: 'role:7', placeId: sectionId('requests') }),
  );
  fireEvent.click(table.getByRole('button', { name: 'Изменить правило для Контракты · Мария' }));
  expect(editor.select).toHaveBeenLastCalledWith(
    expect.objectContaining({ who: 'user:7', placeId: sectionId('contracts') }),
  );
});

it('открывает найденную папку, показывает несохранённое снятие правила и предлагает добавить первое правило', () => {
  const { journal, editor } = props();
  const drafts = { [sectionId('requests')]: [] };
  render(<AccessRuleJournal journal={journal} editor={{ ...editor, drafts }} />);
  const input = screen.getByRole('textbox', { name: 'Поиск по правилам' });
  fireEvent.change(input, { target: { value: '  ЗАПРОСУ ' } });
  expect(screen.queryByText('Мария')).not.toBeInTheDocument();
  expect(screen.getByText(/Правило будет удалено/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Изменить правило для По запросу · Менеджер' }));
  expect(editor.select).toHaveBeenCalledWith(expect.objectContaining({ placeId: sectionId('requests') }));
  fireEvent.change(input, { target: { value: 'нет такой папки' } });
  expect(screen.getByText('Совпадений нет')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Добавить правило' }));
  expect(editor.add).toHaveBeenCalledOnce();
});

it('различает локальное и общее правило для одной папки и по умолчанию открывает локальное', () => {
  const { editor, journal } = props();
  render(<AccessRuleJournal journal={journal} editor={{ ...editor, filter: '4' }} />);
  const local = screen.getByRole('button', { name: 'Изменить правило для Контракты · Менеджер' });
  fireEvent.click(local);
  expect(editor.select).toHaveBeenCalledWith(
    expect.objectContaining({ companyId: '4', placeId: sectionId('contracts', '4') }),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Все правила · Менеджер' }));
  expect(screen.getByRole('button', { name: 'Контракты' }).parentElement).toHaveTextContent('Нет доступа');
  fireEvent.click(screen.getByRole('button', { name: 'Контракты · Все компании' }));
  expect(editor.select).toHaveBeenLastCalledWith(expect.objectContaining({ placeId: sectionId('contracts') }));
  expect(editor.select.mock.calls.at(-1)?.[0].companyId).toBeUndefined();
});

it('в разделе ВЭД фильтрует процессы и исключает назначения компаний', () => {
  const { editor, journal } = props();
  render(<AccessRuleJournal journal={journal} editor={{ ...editor, area: 'ved' }} />);
  expect(screen.getByRole('combobox', { name: 'Процесс' })).toBeInTheDocument();
  expect(screen.queryByRole('combobox', { name: 'Компания' })).not.toBeInTheDocument();
  expect(screen.getByText('Водитель')).toBeInTheDocument();
  expect(screen.queryByText('Мария')).not.toBeInTheDocument();
});

it('возвращает поиск и раскрытые правила после редактирования без пересоздания журнала', () => {
  const { journal, editor } = props();
  const { rerender } = render(<AccessRuleJournal journal={journal} editor={editor} />);
  fireEvent.change(screen.getByRole('textbox', { name: 'Поиск по правилам' }), { target: { value: 'менеджер' } });
  fireEvent.click(screen.getByRole('button', { name: 'Все правила · Менеджер' }));
  const selection = { who: 'role:7', placeId: sectionId('contracts') };
  rerender(<AccessRuleJournal journal={journal} editor={{ ...editor, selection }} />);
  expect(screen.queryByRole('table')).not.toBeInTheDocument();
  rerender(<AccessRuleJournal journal={journal} editor={editor} />);
  expect(screen.getByRole('textbox', { name: 'Поиск по правилам' })).toHaveValue('менеджер');
  expect(screen.getByRole('button', { name: 'Все правила · Менеджер' })).toHaveAttribute('aria-expanded', 'true');
});

it('показывает исключения из правила на все папки и отличает запрет от отсутствия правила', () => {
  const { editor } = props();
  const journal = buildJournal({
    companies: [],
    patterns: [],
    folders: [],
    sections: [
      { section: 'allFiles', companyId: null, rules: [manager] },
      { section: 'contracts', companyId: null, rules: [{ ...manager, rights: { read: false } }] },
    ],
  });
  render(<AccessRuleJournal journal={journal} editor={editor} />);
  expect(screen.getByText('Все папки')).toBeInTheDocument();
  const toggle = screen.getByRole('button', { name: 'Все правила · Менеджер' });
  expect(toggle).toHaveTextContent('1 исключение');
  fireEvent.click(toggle);
  expect(screen.getByRole('button', { name: 'Контракты' }).parentElement).toHaveTextContent('Нет доступа');
});

it('находит одно правило общей ДТ по любому связанному ТС и открывает его в нужном процессе', () => {
  const { editor } = props();
  const journal = buildJournal({
    companies: [],
    patterns: [],
    folders: [],
    sections: [{ section: 'ved', companyId: null, rules: [manager] }],
    ved: {
      rows: ['А123ВС', 'В345ММ'].map((runTitle, index) => ({
        processNumber: 87,
        runTitle,
        runId: String(index + 1),
        shipmentId: '42',
        shipmentTitle: 'ДТ №42',
        companyId: null,
      })),
      rules: [{ target: 'shipment:42', rules: [manager] }],
      legacyAllFiles: [],
    },
  });
  render(<AccessRuleJournal journal={journal} editor={{ ...editor, area: 'ved', filter: '87' }} />);
  fireEvent.change(screen.getByRole('textbox', { name: 'Поиск по правилам' }), { target: { value: 'в345мм' } });
  expect(screen.getByRole('button', { name: 'Все правила · Менеджер' })).toHaveTextContent('ещё 1');
  fireEvent.click(screen.getByRole('button', { name: 'Изменить правило для В345ММ / ДТ №42 · Менеджер' }));
  expect(editor.select).toHaveBeenLastCalledWith(
    expect.objectContaining({ who: 'role:7', processId: '87', placeId: vedKey('shipment:42') }),
  );
});
