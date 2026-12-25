/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

// @vitest-environment jsdom

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React, { useState } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { defaultDocumentSectionRights, type DocumentAccessRule } from '../../../../../contracts/processDocuments';
import { ProcessDocumentsApi } from '../../../../entities/process-document';
import { DocumentPermissionsMatrix } from '../DocumentPermissionsMatrix';
import { DocumentFolderAccessDialog, DocumentOwnerFoldersAccessDialog } from '../DocumentFolderAccessDialog';
import { DocumentSectionAccessDialog } from '../DocumentSectionAccessDialog';
import {
  folderAccessRules,
  isChecked,
  isEditable,
  togglePermission,
  type PermissionValues,
} from '../../model/permissionMatrix';

const client = vi.hoisted(() => ({ list: vi.fn(), resource: vi.fn() }));
vi.mock('@nocobase/client', () => ({ css: () => '', useAPIClient: () => client }));
const role = { name: 'manager', title: 'Менеджеры' };
const employee = { id: '18', nickname: 'Анна', roles: [{ name: 'manager' }] };
beforeEach(() => {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: (query: string) => ({ matches: false, media: query, addListener: vi.fn(), removeListener: vi.fn() }),
  });
  client.resource.mockImplementation((resource) => ({
    list: () => Promise.resolve({ data: { data: resource === 'roles' ? [role] : [employee] } }),
  }));
});

async function select(label: string, option: string) {
  fireEvent.mouseDown(screen.getByRole('combobox', { name: label }));
  const items = await screen.findAllByText(option, { selector: '.ant-select-item-option-content' });
  await act(async () => {
    fireEvent.click(items[items.length - 1]);
  });
}

it('меняет просмотр для всех страниц справочника и сохраняет ограничения родителя и root', async () => {
  const roles = [
    { name: 'root', title: 'Root' },
    { name: 'denied', title: 'Сертификатчик' },
    ...Array.from({ length: 102 }, (_, index) => ({ name: 'role' + index, title: 'Роль ' + index })),
  ];
  client.resource.mockReturnValue({
    list: async ({ page, pageSize }: { page: number; pageSize: number }) => ({
      data: { data: roles.slice((page - 1) * pageSize, page * pageSize), meta: { count: roles.length } },
    }),
  });
  const change = vi.fn<[key: string, rules: DocumentAccessRule[]], void>();
  const constraints = [
    {
      type: 'section' as const,
      section: 'ved' as const,
      title: 'ВЭД',
      policies: [
        {
          rules: roles.map(({ name }) => ({
            kind: 'role' as const,
            subject: name,
            rights: { read: name !== 'denied' },
          })),
          inherited: [],
        },
      ],
    },
  ];
  render(
    <DocumentPermissionsMatrix
      rows={[{ key: 'id', title: 'Бухгалтерия', values: { rules: [], constraints } }]}
      disabled={false}
      onChange={change}
    />,
  );
  const read = screen.getByRole('checkbox', { name: 'Просмотр для всех показанных папок' });
  await waitFor(() => expect(read).toBeEnabled());
  fireEvent.click(read);
  expect(change).toHaveBeenCalledOnce();
  const [key, rules] = change.mock.calls[0];
  expect(key).toBe('id');
  expect(rules).toHaveLength(102);
  expect(rules).toContainEqual({ kind: 'role', subject: 'role101', rights: { read: false } });
  expect(rules.some(({ subject }) => subject === 'root' || subject === 'denied')).toBe(false);
  expect(screen.getByRole('checkbox', { name: 'Бухгалтерия · Загрузка' })).toBeEnabled();
  expect(screen.getByRole('checkbox', { name: 'Бухгалтерия · Скачивание' })).toBeEnabled();
});

it('сохраняет выбор получателя и правки при переключении между ролями и сотрудниками', async () => {
  function Editor() {
    const [rules, setRules] = useState<DocumentAccessRule[]>([]);
    return (
      <DocumentPermissionsMatrix
        rows={[{ key: 'ved', title: 'ВЭД', values: { rules, defaultAllow: defaultDocumentSectionRights('ved') } }]}
        disabled={false}
        onChange={(_key, next) => setRules(next)}
      />
    );
  }
  render(<Editor />);
  await select('Выбор роли', 'Менеджеры');
  const read = screen.getByRole('checkbox', { name: 'ВЭД · Просмотр' });
  expect(read).not.toBeChecked();
  const remove = screen.getByRole('checkbox', { name: 'ВЭД · Удаление' });
  expect(remove).toBeDisabled();
  fireEvent.click(read);
  expect(remove).not.toBeChecked();
  fireEvent.click(remove);
  await select('Кому', 'Сотрудник');
  await select('Выбор сотрудника', 'Анна');
  expect(remove).toBeChecked();
  fireEvent.click(remove);
  expect(remove).not.toBeChecked();
  await select('Кому', 'Роль');
  await waitFor(() => expect(remove).toBeChecked());
  expect(screen.getByText('Менеджеры', { selector: '.ant-select-selection-item' })).toBeVisible();
  await select('Кому', 'Сотрудник');
  await waitFor(() => expect(remove).toBeEnabled());
  expect(remove).not.toBeChecked();
  expect(screen.getByText('Анна', { selector: '.ant-select-selection-item' })).toBeVisible();
});

it('блокирует действия дочерней папки при запрете просмотра родителя', async () => {
  const change = vi.fn();
  render(
    <DocumentPermissionsMatrix
      rows={[
        {
          key: 'child',
          title: 'Счета',
          values: {
            rules: [{ kind: 'role', subject: 'manager', rights: { rename: true } }],
            constraints: [
              {
                type: 'folder',
                title: 'Бухгалтерия',
                grants: { rules: [{ kind: 'role', subject: 'manager', rights: { read: false } }] },
              },
            ],
          },
        },
      ]}
      disabled={false}
      onChange={change}
    />,
  );
  await select('Выбор роли', 'Менеджеры');
  const rename = screen.getByRole('checkbox', { name: 'Счета · Переименование' });
  expect(rename).not.toBeChecked();
  expect(rename).toBeDisabled();
  expect(screen.getAllByLabelText('Ограничено в папке «Бухгалтерия»').length).toBeGreaterThan(0);
});

it('применяет оба черновика по кнопке сохранения, показывает область совпадений и удерживает правки после сбоя', async () => {
  const request = vi.fn(async ({ url }) => {
    if (url === 'processDocuments:getFolderPatternAccess')
      return {
        data: {
          path: ['Архив'],
          key: 'archive',
          ownerLabel: 'во всех компаниях',
          matches: ['Нептун / Архив'],
          matchCount: 2,
          rules: [],
          constraints: [],
        },
      };
    if (url === 'processDocuments:getFolderConstraints') return { data: { constraints: [] } };
    return { data: {} };
  });
  render(
    <DocumentFolderAccessDialog
      folder={{ id: '42', title: 'Архив' }}
      scope={{ companyId: '1', companyArea: 'company' }}
      api={new ProcessDocumentsApi({ request })}
      onSave={vi.fn()}
      onClose={vi.fn()}
    />,
  );
  const rename = await screen.findByRole('checkbox', { name: 'Архив · Переименование' });
  await waitFor(() => expect(rename).toBeEnabled());
  fireEvent.click(rename);
  await select('Применить к', 'Такие папки во всех компаниях');
  expect(await screen.findByText(/Совпадений 2/)).toBeVisible();
  fireEvent.click(screen.getByText('Примеры совпадений'));
  expect(screen.getByText('Нептун / Архив')).toBeVisible();
  const remove = screen.getByRole('checkbox', { name: 'Архив · Удаление' });
  fireEvent.click(remove);
  expect(request.mock.calls.some(([{ url }]) => url.includes(':set'))).toBe(false);
  request.mockRejectedValueOnce(new Error('Конфликт сохранения'));
  const save = screen.getByRole('button', { name: 'Сохранить права' });
  fireEvent.click(save);
  expect(await screen.findByText('Конфликт сохранения')).toBeVisible();
  expect(remove).not.toBeChecked();
  fireEvent.click(save);
  await waitFor(() =>
    expect(request).toHaveBeenLastCalledWith({
      method: 'post',
      url: 'processDocuments:saveAccessChanges',
      data: {
        changes: [
          {
            kind: 'folder',
            folderId: '42',
            expectedGrants: null,
            grants: { rules: [{ kind: 'role', subject: 'manager', rights: { rename: false } }] },
          },
          {
            kind: 'pattern',
            folderId: '42',
            key: 'archive',
            expectedRules: [],
            rules: [{ kind: 'role', subject: 'manager', rights: { delete: false } }],
          },
        ],
      },
    }),
  );
});

it.each(['rename', 'delete'] as const)(
  'разрешение %s сохраняет прежний запрет загрузки у роли и у наследующего её сотрудника',
  (right) => {
    const manager = { kind: 'role' as const, subject: 'manager', title: 'Менеджеры', roles: ['manager'] };
    const employee = { kind: 'user' as const, subject: '18', title: 'Анна', roles: ['manager'] };
    const values = {
      rules: [{ kind: manager.kind, subject: manager.subject, rights: { read: true, write: false } }],
      defaultAllow: defaultDocumentSectionRights('ved'),
    };
    for (const person of [manager, employee]) {
      const updated = { ...values, rules: togglePermission(values, [person], right, true) };
      expect(isChecked(updated, person, right)).toBe(true);
      expect(isChecked(updated, person, 'read')).toBe(true);
      expect(isChecked(updated, person, 'write')).toBe(false);
    }
  },
);

it('сохраняет запрет на загрузку при переключении просмотра до отдельного разрешения', async () => {
  const request = vi.fn(async () => ({ data: { constraints: [] } }));
  render(
    <DocumentFolderAccessDialog
      folder={{
        id: '18',
        title: 'Архив',
        grants: { rules: [{ kind: 'role', subject: 'manager', rights: { write: false } }] },
      }}
      api={new ProcessDocumentsApi({ request })}
      onClose={vi.fn()}
    />,
  );
  const upload = await screen.findByRole('checkbox', { name: 'Архив · Загрузка' });
  await waitFor(() => expect(upload).toBeEnabled());
  expect(upload).not.toBeChecked();
  const read = screen.getByRole('checkbox', { name: 'Архив · Просмотр' });
  expect(read).toBeChecked();
  fireEvent.click(read);
  fireEvent.click(read);
  expect(upload).not.toBeChecked();
  expect(screen.getByRole('checkbox', { name: 'Архив · Скачивание' })).toBeChecked();
  fireEvent.click(upload);
  fireEvent.click(screen.getByRole('button', { name: 'Сохранить права' }));
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'processDocuments:setFolderAccess',
        data: expect.objectContaining({ grants: null }),
      }),
    ),
  );
});

it('раскрывает папки машины и учитывает изменение родителя до сохранения', async () => {
  const request = vi.fn(async ({ url, data }) =>
    url === 'processDocuments:list'
      ? {
          data: {
            breadcrumbs: [],
            files: [],
            folders: data.folderId == null ? [{ id: '1', title: 'Бухгалтерия' }] : [{ id: '2', title: 'Счета' }],
            permissions: { canWrite: true, canDelete: true },
          },
        }
      : { data: { constraints: [] } },
  );
  render(
    <DocumentOwnerFoldersAccessDialog
      api={new ProcessDocumentsApi({ request })}
      scope={{ runId: '12' }}
      title="ТС №12"
      onSaved={vi.fn()}
      onClose={vi.fn()}
    />,
  );
  const parent = await screen.findByRole('checkbox', { name: 'Бухгалтерия · Просмотр' });
  fireEvent.click(await screen.findByRole('button', { name: 'Раскрыть Бухгалтерия' }));
  const child = await screen.findByRole('checkbox', { name: 'Счета · Просмотр' });
  expect(child).toBeEnabled();
  fireEvent.click(parent);
  expect(child).toBeDisabled();
  expect(child).not.toBeChecked();
  fireEvent.click(parent);
  expect(child).toBeChecked();
  expect(child).toBeEnabled();
});

it('из ПКМ «По запросу» показывает права учредительных и прежние локальные ограничения хранимой папки', async () => {
  const key = '["company","по запросу"]';
  const request = vi.fn(async () => ({
    data: {
      companies: [{ id: '1', title: 'Нептун' }],
      sections: ['company', 'requests', 'corporate'].map((section) => ({
        companyId: null,
        section,
        rules: [
          { kind: 'role', subject: 'manager', rights: { read: true, rename: true, delete: section !== 'requests' } },
        ],
      })),
      patterns: [{ key, owner: 'company', path: ['По запросу'], matchCount: 1, rules: [] }],
      folders: [
        {
          id: '1',
          parentId: null,
          title: 'По запросу',
          key,
          companyIds: ['1'],
          ownerId: '1',
          ownerTitle: '',
          grants: { rules: [{ kind: 'role', subject: 'manager', rights: { rename: false } }] },
        },
      ],
    },
  }));
  render(
    <DocumentSectionAccessDialog
      api={new ProcessDocumentsApi({ request })}
      company={{ id: '1', title: 'Нептун' }}
      initialSection="requests"
      onSaved={vi.fn()}
      onClose={vi.fn()}
    />,
  );
  await screen.findByRole('combobox', { name: 'Кому' });
  await select('Кому', 'Менеджеры');
  const parent = screen.getByRole('checkbox', { name: 'По запросу · Удаление' });
  expect(screen.getByRole('checkbox', { name: 'По запросу · Просмотр' })).toBeEnabled();
  expect(parent).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Раскрыть По запросу' }));
  const child = screen.getByRole('button', { name: 'Учредительные документы' });
  fireEvent.click(child);
  expect(screen.getByRole('checkbox', { name: 'Учредительные документы · Удаление' })).toBeDisabled();
  expect(screen.getByRole('checkbox', { name: 'Учредительные документы · Переименование' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Ограничения сохранённой папки' }));
  fireEvent.click(screen.getByRole('checkbox', { name: 'Ограничения сохранённой папки · Переименование' }));
  fireEvent.click(child);
  expect(screen.getByRole('checkbox', { name: 'Учредительные документы · Переименование' })).toBeEnabled();
});

it.each(['общие', 'локальные'])(
  'выдаёт первые права на корень компании и показывает наследование до сохранения (%s)',
  async (mode) => {
    const request = vi.fn(async () => ({
      data: { companies: [{ id: '1', title: 'Нептун' }], patterns: [], sections: [], folders: [] },
    }));
    const company = mode === 'локальные' ? { id: '1', title: 'Нептун' } : undefined;
    render(
      <DocumentSectionAccessDialog
        api={new ProcessDocumentsApi({ request })}
        company={company}
        onSaved={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    fireEvent.click(await screen.findByRole('button', { name: /Добавить правило/ }));
    await select('Кому', 'Менеджеры');
    fireEvent.click(screen.getByRole('button', { name: 'По запросу' }));
    expect(screen.getByRole('checkbox', { name: 'По запросу · Просмотр' })).toBeDisabled();
    expect(screen.queryByText('Файлы в корне компании')).toBeNull();
    expect(screen.queryByText(/\d+ пап(ка|ки|ок)/)).toBeNull();
    const root = 'Все папки';
    fireEvent.click(screen.getByRole('button', { name: root }));
    const parent = screen.getByRole('checkbox', { name: root + ' · Просмотр' });
    expect(parent).not.toBeChecked();
    expect(parent).toBeEnabled();
    fireEvent.click(parent);
    fireEvent.click(screen.getByRole('button', { name: 'По запросу' }));
    const child = screen.getByRole('checkbox', { name: 'По запросу · Просмотр' });
    expect(child).toBeEnabled();
    expect(child).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'По запросу · Скачивание' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'ВЭД' }));
    expect(screen.getByRole('combobox', { name: 'Процесс' })).toBeVisible();
    expect(screen.getByRole('checkbox', { name: 'Все папки · Просмотр' })).not.toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: 'Компании' }));
    expect(screen.getByRole('checkbox', { name: 'По запросу · Просмотр' })).toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить правило' }));
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith(
        expect.objectContaining({
          url: 'processDocuments:saveAccessChanges',
          data: {
            changes: [
              {
                kind: 'section',
                section: 'allFiles',
                companyId: company?.id,
                expectedRules: [],
                rules: [{ kind: 'role', subject: 'manager', rights: { read: true, write: false, download: false } }],
              },
            ],
          },
        }),
      ),
    );
  },
);

it('переходит к единственной компании папки и сохраняет ограничение с общим правилом одной операцией', async () => {
  const key = '["company","тест"]';
  const snapshot = {
    companies: [
      { id: '1', title: 'Нептун' },
      { id: '2', title: 'Альфа' },
    ],
    sections: [],
    patterns: [{ key, owner: 'company', path: ['Тест'], folderId: '4', matchCount: 1, rules: [] }],
    folders: [
      { id: '4', key, title: 'Тест', parentId: null, ownerId: '2', ownerTitle: '', companyIds: ['2'], grants: null },
    ],
  };
  const request = vi.fn().mockResolvedValueOnce({ data: snapshot }).mockResolvedValue({ data: true });
  render(
    <DocumentSectionAccessDialog api={new ProcessDocumentsApi({ request })} onSaved={vi.fn()} onClose={vi.fn()} />,
  );
  fireEvent.click(await screen.findByRole('button', { name: /Добавить правило/ }));
  await select('Кому', 'Менеджеры');
  fireEvent.click(screen.getByRole('checkbox', { name: 'Все папки · Просмотр' }));
  fireEvent.click(screen.getByRole('button', { name: 'Тест' }));
  expect(screen.getByRole('combobox', { name: 'Компания' })).toBeVisible();
  expect(screen.getByText('Альфа', { selector: '.ant-select-selection-item' })).toBeVisible();
  const read = screen.getByRole('checkbox', { name: 'Тест · Просмотр' });
  expect(read).toBeChecked();
  fireEvent.click(read);
  fireEvent.click(screen.getByRole('button', { name: 'Сохранить правила' }));
  await waitFor(() =>
    expect(request).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: {
          changes: [
            expect.objectContaining({ kind: 'section', section: 'allFiles' }),
            {
              kind: 'folder',
              folderId: '4',
              grants: { rules: [{ kind: 'role', subject: 'manager', rights: { read: false } }] },
              expectedGrants: null,
            },
          ],
        },
      }),
    ),
  );
});

it('редактирует общее правило и ограничивает вложенные папки поставок одним сохранением, учитывая черновики и повтор после сбоя', async () => {
  const key = '["shipment","бухгалтерия"]';
  const initial = [{ kind: 'role', subject: 'manager', rights: { read: true } }];
  const snapshot = {
    companies: [{ id: '1', title: 'Нептун' }],
    sections: [{ section: 'ved', companyId: null, rules: initial }],
    patterns: [{ key, owner: 'shipment', path: ['Бухгалтерия'], matchCount: 0, rules: [] }],
    folders: [],
  };
  const request = vi
    .fn()
    .mockResolvedValueOnce({ data: { data: snapshot } })
    .mockRejectedValueOnce(new Error('Конфликт сохранения'))
    .mockResolvedValue({ data: true });
  const onSaved = vi.fn();
  render(
    <DocumentSectionAccessDialog api={new ProcessDocumentsApi({ request })} onSaved={onSaved} onClose={vi.fn()} />,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'ВЭД' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Изменить правило для Все папки · Менеджеры' }));
  fireEvent.click(screen.getByRole('checkbox', { name: 'Все папки · Удаление' }));
  fireEvent.click(screen.getByRole('button', { name: 'Раскрыть Транспортные средства (ТС)' }));
  fireEvent.click(screen.getByRole('button', { name: 'Раскрыть Таможенные декларации (ДТ)' }));
  fireEvent.click(screen.getByRole('button', { name: 'Бухгалтерия' }));
  const remove = screen.getByRole('checkbox', { name: 'Бухгалтерия · Удаление' });
  expect(remove).toBeChecked();
  expect(screen.getAllByText('Из «Таможенные декларации (ДТ)»').length).toBeGreaterThan(0);
  expect(screen.getByRole('checkbox', { name: 'Бухгалтерия · Переименование' })).toBeDisabled();
  fireEvent.click(remove);
  await select('Кому', 'Анна');
  expect(screen.getByRole('checkbox', { name: 'Бухгалтерия · Удаление' })).not.toBeChecked();
  await select('Кому', 'Менеджеры');
  expect(request).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: 'Сохранить правила' }));
  expect(await screen.findByText('Конфликт сохранения')).toBeVisible();
  expect(screen.getByRole('checkbox', { name: 'Бухгалтерия · Удаление' })).not.toBeChecked();
  const retry = screen.getByRole('button', { name: 'Сохранить правила' });
  await waitFor(() => {
    expect(retry).toBeEnabled();
    expect(retry).not.toHaveClass('ant-btn-loading');
  });
  fireEvent.click(retry);
  await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
  expect(request).toHaveBeenLastCalledWith({
    method: 'post',
    url: 'processDocuments:saveAccessChanges',
    data: {
      changes: [
        {
          kind: 'section',
          section: 'ved',
          rules: [{ kind: 'role', subject: 'manager', rights: { read: true, delete: true } }],
          expectedRules: initial,
        },
        {
          kind: 'pattern',
          key,
          rules: [{ kind: 'role', subject: 'manager', rights: { delete: false } }],
          expectedRules: [],
        },
      ],
    },
  });
});

it('при чтении старых grant-списков сохраняет права, полученные сотрудником одновременно через роль и лично', () => {
  const rules = folderAccessRules([
    { kind: 'role', subject: 'manager', level: 'delete' },
    { kind: 'user', subject: '18', level: 'read' },
  ]);
  const person = { kind: 'user' as const, subject: '18', title: 'Анна', roles: ['manager'] };
  expect(isChecked({ rules, defaultAllow: false }, person, 'delete')).toBe(true);
});

it('проверяет раздел и вложенную папку по одной роли и учитывает личное разрешение', () => {
  const person = { kind: 'user' as const, subject: '18', title: 'Анна', roles: ['manager', 'observer'] };
  const manager: DocumentAccessRule = { kind: 'role', subject: 'manager', rights: { read: true, download: true } };
  const values: PermissionValues = {
    constraints: [{ type: 'section', section: 'ved', title: 'ВЭД', policies: [{ rules: [manager], inherited: [] }] }],
    rules: [{ ...manager, rights: { download: false } }],
  };
  expect(isChecked(values, person, 'read')).toBe(true);
  expect(isChecked(values, person, 'download')).toBe(false);
  expect(isEditable(values, person, 'download')).toBe(true);
  const rules = togglePermission(values, [person], 'download', true);
  expect(rules).toContainEqual({ kind: 'user', subject: '18', rights: { download: true } });
  expect(isChecked({ ...values, rules }, person, 'download')).toBe(true);
  expect(togglePermission({ ...values, rules }, [person], 'download', false)).toEqual(values.rules);
});

it('для скачивания из общей папки рейса требует одну роль с доступом ко всем компаниям', () => {
  const person = { kind: 'user' as const, subject: '18', title: 'Анна', roles: ['manager', 'observer'] };
  const values: PermissionValues = {
    constraints: [
      {
        type: 'section',
        section: 'ved',
        title: 'ВЭД',
        policies: person.roles.map((subject) => ({
          inherited: [],
          rules: [{ kind: 'role', subject, rights: { read: true, download: true } }],
        })),
      },
    ],
    rules: [],
  };
  expect(isChecked(values, person, 'read')).toBe(true);
  expect(isChecked(values, person, 'download')).toBe(false);
  expect(isEditable(values, person, 'download')).toBe(false);
  expect(togglePermission(values, [person], 'download', true)).toEqual([]);
});

it('сразу открывает сохранённые правила роли и отправляет только изменённые права', async () => {
  const rules = [{ kind: 'role', subject: 'manager', rights: { read: true, write: true } }];
  const snapshot = {
    companies: [{ id: '1', title: 'Нептун' }],
    sections: [
      ...['ved', 'contracts', 'requests'].map((section) => ({ section, companyId: null, rules })),
      { section: 'permits', companyId: '1', rules },
    ],
    patterns: [],
    folders: [],
  };
  const request = vi
    .fn()
    .mockResolvedValueOnce({ data: { data: snapshot } })
    .mockResolvedValue({ data: true });
  render(
    <DocumentSectionAccessDialog api={new ProcessDocumentsApi({ request })} onClose={vi.fn()} onSaved={vi.fn()} />,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'ВЭД' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Изменить правило для Все папки · Менеджеры' }));
  const dot = (name: string) => within(screen.getByRole('button', { name })).queryByLabelText('Есть отдельное правило');
  const check = (name: string) => screen.getByRole('checkbox', { name });
  expect(check('Все папки · Скачивание')).toBeChecked();
  fireEvent.click(check('Все папки · Скачивание'));
  expect(check('Все папки · Загрузка')).toBeChecked();
  fireEvent.click(screen.getByRole('button', { name: 'Компании' }));
  await waitFor(() => expect(dot('Контракты')).toBeVisible());
  expect(dot('По запросу')).toBeVisible();
  expect(dot('Разрешительные документы')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Контракты' }));
  expect(check('Контракты · Скачивание')).toBeChecked();
  fireEvent.click(check('Контракты · Загрузка'));
  expect(check('Контракты · Скачивание')).toBeChecked();
  await select('Кому', 'Анна');
  expect(dot('Контракты')).toBeNull();
  await select('Кому', 'Менеджеры');
  expect(check('Контракты · Загрузка')).not.toBeChecked();
  fireEvent.click(screen.getByRole('button', { name: 'ВЭД' }));
  expect(check('Все папки · Скачивание')).not.toBeChecked();
  fireEvent.click(screen.getByRole('button', { name: 'Назад' }));
  expect(screen.getByRole('button', { name: 'Изменить правило для Все папки · Менеджеры' })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Сохранить правила' }));
  await waitFor(() =>
    expect(request).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: {
          changes: [
            {
              kind: 'section',
              section: 'ved',
              rules: [{ ...rules[0], rights: { read: true, write: true, download: false } }],
              expectedRules: rules,
            },
            {
              kind: 'section',
              section: 'contracts',
              rules: [{ ...rules[0], rights: { read: true, write: false } }],
              expectedRules: rules,
            },
          ],
        },
      }),
    ),
  );
});

it('выдаёт новый просмотр без передачи файлов и меняет загрузку отдельно от скачивания', () => {
  const manager = { kind: 'role' as const, subject: 'manager', roles: ['manager'], title: 'Менеджер' };
  const values = { defaultAllow: defaultDocumentSectionRights('ved'), rules: [] as DocumentAccessRule[] };
  values.rules = togglePermission(values, [manager], 'read', true);
  expect(values.rules[0].rights).toEqual({ read: true, write: false, download: false });
  values.rules = togglePermission(values, [manager], 'download', true);
  expect(values.rules[0].rights).toEqual({ read: true, write: false, download: true });
  values.rules = togglePermission(values, [manager], 'write', true);
  values.rules = togglePermission(values, [manager], 'download', false);
  expect(values.rules[0].rights).toEqual({ read: true, write: true, download: false });
});

it('редактирует папки статусов в одной компании и возвращается к фильтру журнала из ВЭД', async () => {
  const request = vi
    .fn()
    .mockResolvedValueOnce({
      data: {
        companies: [{ id: '1', title: 'Альфа' }],
        sections: [
          {
            section: 'allFiles',
            companyId: null,
            rules: [{ kind: 'role', subject: 'manager', rights: { read: true, download: true } }],
          },
        ],
        patterns: [],
        folders: [],
      },
    })
    .mockResolvedValue({ data: true });
  render(
    <DocumentSectionAccessDialog api={new ProcessDocumentsApi({ request })} onClose={vi.fn()} onSaved={vi.fn()} />,
  );
  await screen.findByRole('button', { name: 'Добавить правило' });
  fireEvent.change(screen.getByRole('textbox', { name: 'Поиск по правилам' }), { target: { value: 'менедж' } });
  fireEvent.click(await screen.findByRole('button', { name: 'Изменить правило для Все папки · Менеджеры' }));
  await select('Компания', 'Альфа');
  fireEvent.click(screen.getByRole('button', { name: 'Раскрыть Разрешительные документы' }));
  fireEvent.click(screen.getByRole('button', { name: 'Архив' }));
  const read = screen.getByRole('checkbox', { name: 'Архив · Просмотр' });
  expect(read).toBeChecked();
  fireEvent.click(read);
  fireEvent.click(screen.getByRole('button', { name: 'Раскрыть Контракты' }));
  fireEvent.click(screen.getByRole('button', { name: 'Недействующий' }));
  expect(screen.getByRole('checkbox', { name: 'Недействующий · Скачивание' })).toBeChecked();
  fireEvent.click(screen.getByRole('button', { name: 'ВЭД' }));
  fireEvent.click(screen.getByRole('button', { name: 'Назад' }));
  expect(screen.getByRole('textbox', { name: 'Поиск по правилам' })).toHaveValue('менедж');
  expect(screen.getByRole('button', { name: 'Компании' })).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(screen.getByRole('button', { name: 'Сохранить правило' }));
  await waitFor(() =>
    expect(request).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: {
          changes: [
            {
              kind: 'section',
              section: 'permitsArchive',
              companyId: '1',
              expectedRules: [],
              rules: [{ kind: 'role', subject: 'manager', rights: { read: false } }],
            },
          ],
        },
      }),
    ),
  );
});
