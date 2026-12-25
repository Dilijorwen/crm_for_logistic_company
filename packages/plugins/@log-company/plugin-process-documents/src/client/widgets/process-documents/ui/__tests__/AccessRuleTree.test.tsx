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
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { documentPatternKey, type DocumentAccessJournal } from '../../../../../contracts/processDocuments';
import { buildJournal } from '../../model/permissionJournal';
import { AccessRuleTree } from '../AccessRuleTree';

const companies = [
  { id: '10', title: 'Нептун' },
  { id: '20', title: 'БЛ Логистик' },
  { id: '30', title: 'Агробизнес' },
];

function exampleTree() {
  const snapshot: DocumentAccessJournal = { companies, sections: [], folders: [], patterns: [] };
  function add(path: string[], owners = companies) {
    const key = documentPatternKey('company', path);
    snapshot.patterns.push({ key, path, owner: 'company', matchCount: owners.length, rules: [] });
    for (const owner of owners) {
      const parent = snapshot.folders.find(
        (folder) => folder.ownerId === owner.id && folder.key === documentPatternKey('company', path.slice(0, -1)),
      );
      snapshot.folders.push({
        id: String(snapshot.folders.length + 1),
        title: path[path.length - 1],
        parentId: parent?.id ?? null,
        key,
        ownerId: owner.id,
        ownerTitle: '',
        companyIds: [owner.id],
        grants: null,
      });
    }
    return 'pattern:' + key;
  }
  const reports = add(['Отчёты']);
  add(['Отчёты', 'Бухгалтерия']);
  const finance = add(['Отчёты', 'Финансы'], companies.slice(0, 2));
  const audit = add(['Отчёты', 'Сверки'], companies.slice(0, 1));
  const auditFolder = 'folder:' + snapshot.folders[snapshot.folders.length - 1].id;
  add(['Тест']);
  add(['Тест', 'Сверки']);
  const journal = buildJournal(snapshot);
  const active = journal.places.get(finance);
  if (!active) throw new Error('В дереве не найдена папка «Финансы»');
  const props: React.ComponentProps<typeof AccessRuleTree> = {
    journal,
    area: 'companies',
    active,
    selection: { who: 'role:manager', placeId: finance },
    onSelect: vi.fn(),
    configured: new Set([finance]),
    disabled: false,
  };
  return { props, finance, reports, audit, auditFolder };
}

describe('Дерево папок в журнале прав', () => {
  it('раскрывает путь и показывает предупреждение только там, где папка есть не у всех', async () => {
    const { props } = exampleTree();
    render(<AccessRuleTree {...props} />);
    const selected = await screen.findByRole('button', { name: 'Финансы' });
    expect(selected).toHaveAttribute('aria-pressed', 'true');
    expect(within(selected).getByLabelText('Есть отдельное правило')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /Где нет папки/ })).toHaveLength(2);
    expect(screen.queryByText('Нептун')).not.toBeInTheDocument();
    const warning = screen.getByRole('button', { name: 'Где нет папки «Финансы»' });
    fireEvent.mouseEnter(warning);
    await waitFor(() => expect(screen.getByText('Агробизнес')).toBeVisible());
    expect(screen.queryByText('Нептун')).not.toBeInTheDocument();
    expect(screen.queryByText('БЛ Логистик')).not.toBeInTheDocument();
    fireEvent.click(warning);
    fireEvent.mouseLeave(warning);
    expect(warning).toHaveAttribute('aria-expanded', 'true');
    fireEvent.keyDown(warning, { key: 'Escape' });
    expect(warning).toHaveAttribute('aria-expanded', 'false');
    expect(props.onSelect).not.toHaveBeenCalled();
  });

  it('показывает список с клавиатуры и не путает одноимённые подпапки разных веток', async () => {
    const { props } = exampleTree();
    render(<AccessRuleTree {...props} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Раскрыть Тест' }));
    expect(await screen.findAllByRole('button', { name: 'Сверки' })).toHaveLength(2);
    const warning = screen.getByRole('button', { name: 'Где нет папки «Сверки»' });
    fireEvent.focus(warning);
    await waitFor(() => expect(screen.getByText('БЛ Логистик')).toBeVisible());
    expect(screen.getByText('Агробизнес')).toBeVisible();
    expect(screen.queryByText('Нептун')).toBeNull();
    fireEvent.blur(warning);
    await waitFor(() => expect(warning).toHaveAttribute('aria-expanded', 'false'));
    expect(props.onSelect).not.toHaveBeenCalled();
  });

  it('открывает уникальную папку в компании и сохраняет роль, общий путь остаётся в общих правах', async () => {
    const { props, finance, auditFolder } = exampleTree();
    render(<AccessRuleTree {...props} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Сверки' }));
    expect(props.onSelect).toHaveBeenCalledWith({ who: 'role:manager', companyId: '10', placeId: auditFolder });
    fireEvent.click(screen.getByRole('button', { name: 'Финансы' }));
    expect(props.onSelect).toHaveBeenLastCalledWith({ who: 'role:manager', placeId: finance });
  });

  it('позволяет вернуться к несохранённому общему правилу даже при одном экземпляре', async () => {
    const { props, audit } = exampleTree();
    render(<AccessRuleTree {...props} configured={new Set([audit])} />);
    const button = await screen.findByRole('button', { name: 'Сверки' });
    expect(within(button).getByLabelText('Есть отдельное правило')).toBeInTheDocument();
    fireEvent.click(button);
    expect(props.onSelect).toHaveBeenCalledWith({ who: 'role:manager', placeId: audit });
  });

  it('при сворачивании ветки с текущей папкой выбирает видимую родительскую папку', async () => {
    const { props, reports } = exampleTree();
    render(<AccessRuleTree {...props} />);
    expect(screen.queryByRole('button', { name: 'Свернуть Все папки' })).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: 'Свернуть Отчёты' }));
    expect(screen.queryByRole('button', { name: 'Финансы' })).toBeNull();
    expect(props.onSelect).toHaveBeenCalledWith({ who: 'role:manager', placeId: reports });
  });

  it('показывает одну ДТ под каждым связанным ТС и редактирует одно правило процесса без смены компании', async () => {
    const journal = buildJournal({
      companies,
      sections: [],
      folders: [],
      patterns: [],
      ved: {
        rows: ['101', '102'].map((runId) => ({
          processNumber: 87,
          runId,
          runTitle: 'ТС №' + runId,
          shipmentId: '4',
          shipmentTitle: 'ДТ №4',
          companyId: '10',
        })),
        rules: [],
        legacyAllFiles: [],
      },
    });
    const active = journal.places.get('ved:shipment:4');
    if (!active) throw new Error('В дереве не найдена общая ДТ');
    const onSelect = vi.fn();
    const selection = { who: 'role:manager', processId: '87', placeId: active.id };
    render(
      <AccessRuleTree
        journal={journal}
        area="ved"
        active={active}
        selection={selection}
        configured={new Set([active.id])}
        onSelect={onSelect}
        disabled={false}
      />,
    );
    expect(await screen.findByRole('button', { name: 'Весь процесс' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Свернуть Весь процесс' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Раскрыть ТС №102' }));
    const links = screen.getAllByRole('button', { name: 'ДТ №4' });
    expect(links).toHaveLength(2);
    for (const link of links) {
      expect(within(link).getByLabelText('Есть отдельное правило')).toBeInTheDocument();
      fireEvent.click(link);
      expect(onSelect).toHaveBeenLastCalledWith(selection);
    }
    expect(screen.queryByRole('button', { name: /Где нет папки/ })).toBeNull();
  });
});
