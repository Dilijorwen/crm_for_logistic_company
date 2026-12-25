/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React, { useMemo, useState } from 'react';
import { Badge, Button, Empty, Input, Pagination, Select, theme } from 'antd';
import {
  DownOutlined,
  EditOutlined,
  PlusOutlined,
  SearchOutlined,
  TeamOutlined,
  UpOutlined,
  UserOutlined,
} from '@ant-design/icons';
import { journalPermissions } from '../model/journalPermissions';
import { captions, editableDocumentRights, isChecked } from '../model/permissionMatrix';
import {
  journalListPlaces,
  rootId,
  selectionForPlace,
  subjectId,
  type Journal,
  type JournalPlace,
} from '../model/permissionJournal';
import { recipientTitle, type PermissionJournalEditor } from '../model/usePermissionJournal';
import { vedPaths } from '../model/vedJournal';
import { accessRuleJournalClass } from './accessRuleJournalStyles';

type JournalEditor = Pick<
  PermissionJournalEditor,
  'recipients' | 'area' | 'filter' | 'setFilter' | 'drafts' | 'saving' | 'select' | 'selection' | 'add'
>;
type Props = { editor: JournalEditor; journal: Journal };
type Item = { place: JournalPlace; path: string; scope: string; removed: boolean; changed: boolean };
type Row = { who: string; name: string; employee: boolean; items: Item[] };

const pageSize = 50;
const plural = new Intl.PluralRules('ru');

function countLabel([first, ...others]: Item[]) {
  const { place } = first;
  const root = place.id === rootId(place.area, place.companyIds[0], place.processId);
  const exceptions = others.every(
    (item) => first.scope === item.scope && (root || item.path.startsWith(first.path + ' / ')),
  );
  if (!exceptions) return '+ ещё ' + others.length;
  const form = plural.select(others.length);
  return others.length + ' ' + (form === 'one' ? 'исключение' : form === 'few' ? 'исключения' : 'исключений');
}

function useJournalRows({ journal, editor }: Props, query: string, globalTitle: string) {
  const { recipients, area, filter, drafts } = editor;
  const isEditing = !!editor.selection;
  const rows = useMemo(() => {
    if (isEditing) return [];
    const groups = new Map<string, Row>();
    for (const place of journalListPlaces(journal, area, filter)) {
      const current = drafts[place.id] ?? place.rules;
      if (!current.length && !place.rules.length) continue;
      const selection = selectionForPlace(place, filter);
      const scope = filter !== 'global' && !selection.companyId && !selection.processId ? globalTitle : '';
      const before = new Map(place.rules.map((rule) => [subjectId(rule), rule]));
      const after = current === place.rules ? before : new Map(current.map((rule) => [subjectId(rule), rule]));
      const rules = before === after ? after : new Map([...before, ...after]);
      for (const [who, rule] of rules) {
        const group: Row = groups.get(who) ?? {
          who,
          name: recipientTitle(who, recipients),
          employee: rule.kind === 'user',
          items: [],
        };
        const removed = !after.has(who);
        const previous = before.get(who);
        const changed =
          removed || !previous || editableDocumentRights.some((r) => rule.rights[r] !== previous.rights[r]);
        group.items.push({ place, path: place.path.join(' / '), scope, removed, changed });
        groups.set(who, group);
      }
    }
    // В конкретной компании или процессе по умолчанию открываем местное правило.
    for (const row of groups.values()) row.items.sort((a, b) => Number(!!a.scope) - Number(!!b.scope));
    return Array.from(groups.values());
  }, [journal, area, filter, recipients, drafts, globalTitle, isEditing]);
  return useMemo(() => {
    const search = query.trim().toLowerCase();
    if (!search) return rows;
    return rows.flatMap((row) => {
      if ([row.name, row.employee ? 'Сотрудник' : 'Роль'].some((text) => text.toLowerCase().includes(search)))
        return [row];
      // Общая ДТ может находиться под несколькими ТС, но правило для неё одно.
      const matches: Item[] = [];
      const others: Item[] = [];
      for (const item of row.items) {
        const path = vedPaths(item.place).find((parts) => parts.join(' / ').toLowerCase().includes(search));
        if (path) matches.push({ ...item, path: path.join(' / ') });
        else others.push(item);
      }
      return matches.length ? [{ ...row, items: [...matches, ...others] }] : [];
    });
  }, [rows, query]);
}

function JournalRow({
  row,
  editor,
  journal,
  expanded,
  toggle,
}: Props & { row: Row; expanded: boolean; toggle: () => void }) {
  const { who, name, employee, items } = row;
  const first = items[0];
  const recipient = editor.recipients.get(who);
  const { token } = theme.useToken();
  function edit(item: Item) {
    editor.select({ ...selectionForPlace(item.place, editor.filter), who });
  }
  function accessText(item: Item, summary = false) {
    if (item.removed) return 'Правило будет удалено';
    if (!recipient) return summary ? '' : 'Получатель недоступен';
    const values = journalPermissions(journal, item.place, editor.drafts);
    if (!isChecked(values, recipient, 'read')) return 'Нет доступа';
    if (summary) return '';
    return editableDocumentRights
      .filter((right) => right === 'read' || isChecked(values, recipient, right))
      .map((right) => captions[right])
      .join(', ');
  }
  const editingTitle = [first.path, first.scope].filter(Boolean).join(' · ');
  return (
    <>
      <tr className={expanded ? 'journal-open' : undefined}>
        <td>
          <div className="journal-person">
            <span
              className="journal-icon"
              aria-hidden
              style={
                employee
                  ? { color: token.colorSuccessText, background: token.colorSuccessBg, borderRadius: '50%' }
                  : { color: token.colorPrimaryText, background: token.colorPrimaryBg }
              }
            >
              {employee ? <UserOutlined /> : <TeamOutlined />}
            </span>
            <div>
              {name}
              {items.some((item) => item.changed) && (
                <Badge aria-label="Есть несохранённые изменения" color={token.colorPrimary} />
              )}
              {employee && <small>Сотрудник</small>}
            </div>
          </div>
        </td>
        <td>
          <div className="journal-summary">
            <span>{[editingTitle, accessText(first, true)].filter(Boolean).join(' · ')}</span>
            {items.length > 1 && (
              <Button
                type="link"
                size="small"
                aria-label={'Все правила · ' + name}
                aria-expanded={expanded}
                onClick={toggle}
              >
                {expanded ? 'Свернуть' : countLabel(items)}
                {expanded ? <UpOutlined /> : <DownOutlined />}
              </Button>
            )}
          </div>
        </td>
        <td className="journal-actions">
          <Button
            icon={<EditOutlined />}
            aria-label={'Изменить правило для ' + editingTitle + ' · ' + name}
            disabled={editor.saving}
            onClick={() => edit(first)}
          >
            <span className="journal-edit-text">Изменить</span>
          </Button>
        </td>
      </tr>
      {expanded && items.length > 1 && (
        <tr>
          <td className="journal-details" colSpan={3}>
            {items.map((item) => (
              <div key={item.place.id}>
                <Button type="link" size="small" disabled={editor.saving} onClick={() => edit(item)}>
                  {item.path}
                  {item.scope && ' · ' + item.scope}
                </Button>
                <span>{accessText(item)}</span>
              </div>
            ))}
          </td>
        </tr>
      )}
    </>
  );
}

export function AccessRuleJournal({ editor, journal }: Props) {
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState<string>();
  const [page, setPage] = useState(1);
  const isVed = editor.area === 'ved';
  const globalTitle = isVed ? 'Все процессы' : 'Все компании';
  const rows = useJournalRows({ editor, journal }, query, globalTitle);
  const currentPage = Math.max(1, Math.min(page, Math.ceil(rows.length / pageSize)));
  const options = useMemo(
    () => [
      { value: 'global', label: globalTitle },
      ...Array.from(isVed ? journal.processes : journal.companies, ([value, label]) => ({ value, label })),
    ],
    [isVed, globalTitle, journal],
  );
  const { token } = theme.useToken();
  // При возврате из редактора сохраняются поисковый запрос, раскрытие и номер страницы.
  if (editor.selection) return null;
  function updateQuery(value: string) {
    setQuery(value);
    setExpanded(undefined);
    setPage(1);
  }
  return (
    <div
      className={accessRuleJournalClass}
      style={
        {
          color: token.colorText,
          '--journal-line': token.colorBorderSecondary,
          '--journal-quiet': token.colorTextSecondary,
        } as React.CSSProperties
      }
    >
      <div className="journal-tools">
        <Select
          aria-label={isVed ? 'Процесс' : 'Компания'}
          showSearch
          optionFilterProp="label"
          value={editor.filter}
          disabled={editor.saving}
          onChange={(value) => {
            updateQuery('');
            editor.setFilter(value);
          }}
          options={options}
        />
        <Input
          aria-label="Поиск по правилам"
          prefix={<SearchOutlined />}
          value={query}
          allowClear
          placeholder="Роль, сотрудник или папка"
          onChange={(e) => updateQuery(e.target.value)}
        />
        <Button type="primary" icon={<PlusOutlined aria-hidden />} disabled={editor.saving} onClick={editor.add}>
          Добавить правило
        </Button>
      </div>
      <div className="journal-frame" key={currentPage}>
        <table aria-label="Правила доступа">
          <thead>
            <tr>
              <th scope="col">Кому</th>
              <th scope="col">Папки с правилами</th>
              <th scope="col" aria-label="Действия" />
            </tr>
          </thead>
          <tbody>
            {rows.slice((currentPage - 1) * pageSize, currentPage * pageSize).map((row) => (
              <JournalRow
                key={row.who}
                row={row}
                journal={journal}
                editor={editor}
                expanded={row.who === expanded}
                toggle={() => setExpanded(row.who === expanded ? undefined : row.who)}
              />
            ))}
          </tbody>
        </table>
        {!rows.length && (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={query.trim() ? 'Совпадений нет' : 'В этой области пока нет правил'}
          />
        )}
      </div>
      {rows.length > pageSize && (
        <Pagination
          current={currentPage}
          pageSize={pageSize}
          total={rows.length}
          showSizeChanger={false}
          onChange={setPage}
          size="small"
        />
      )}
    </div>
  );
}
