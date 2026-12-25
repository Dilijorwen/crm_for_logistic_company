/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React from 'react';
import { Button, Checkbox, Select, Typography } from 'antd';
import { LockOutlined } from '@ant-design/icons';
import type { DocumentRight } from '../../../../contracts/processDocuments';
import {
  captions,
  editableDocumentRights,
  isChecked,
  isEditable,
  restriction,
  togglePermission,
  type PermissionValues,
  type Recipient,
} from '../model/permissionMatrix';
import { journalPermissions } from '../model/journalPermissions';
import { subjectId, type Journal, type JournalPlace } from '../model/permissionJournal';
import { groups, type PermissionJournalEditor, type RuleSelection } from '../model/usePermissionJournal';
import { AccessRuleTree } from './AccessRuleTree';

function rightDescription(values: PermissionValues, person: Recipient, right: DocumentRight, place: JournalPlace) {
  if (person.roles.includes('root')) return 'У системного администратора полный доступ';
  const parent = restriction(values, person, right);
  if (parent) return 'Запрещено в «' + parent.title + '»';
  if (right !== 'read' && !isChecked(values, person, 'read')) return 'Сначала нужен просмотр';
  const state = isChecked(values, person, right) ? 'Разрешено' : 'Запрещено';
  const explicit = values.rules.find((rule) => subjectId(rule) === subjectId(person));
  if (explicit?.rights[right] != null) return state + ' здесь';
  if (
    person.kind === 'user' &&
    values.rules.some(
      (rule) => rule.kind === 'role' && person.roles.includes(rule.subject) && rule.rights[right] != null,
    )
  ) {
    return state + ' по роли';
  }
  if (
    values.inherited?.some(
      (rule) =>
        rule.rights[right] != null &&
        (subjectId(rule) === subjectId(person) || (rule.kind === 'role' && person.roles.includes(rule.subject))),
    )
  ) {
    return state + (place.area === 'ved' ? ' для всех процессов' : ' для всех компаний');
  }
  if (values.allFiles && isChecked(values, person, right)) {
    const granted = (rule: (typeof values.rules)[number]) =>
      rule.rights[right] &&
      (subjectId(rule) === subjectId(person) || (rule.kind === 'role' && person.roles.includes(rule.subject)));
    if (place.area === 'ved' && (values.allFiles.local.some(granted) || values.allFiles.common.some(granted)))
      return 'Из прежнего правила';
    if (values.allFiles.local.some(granted)) return 'Унаследовано от компании';
    if (values.allFiles.common.some(granted)) return 'Разрешено для всех компаний';
  }
  if ((right === 'download' || right === 'write') && place.kind === 'section' && isChecked(values, person, right)) {
    return 'Разрешено ранее';
  }
  if ((place.kind !== 'section' || place.path.length > 1) && isChecked(values, person, right)) {
    return 'Из «' + (place.path[place.path.length - 2] ?? (place.processId ? 'Весь процесс' : 'Все папки')) + '»';
  }
  return 'Доступ не выдан';
}

function PermissionRows({
  place,
  values,
  editor,
}: {
  place: JournalPlace;
  values: PermissionValues;
  editor: PermissionJournalEditor;
}) {
  const { selected, saving } = editor;
  const title = place.path[place.path.length - 1];
  const keys = new Set(selected.map(subjectId));
  const otherRules = values.rules.filter((rule) => !keys.has(subjectId(rule)));
  const rows = editableDocumentRights.map((right) => {
    const editable = selected.filter((person) => isEditable(values, person, right));
    const total = selected.filter((person) => isChecked(values, person, right)).length;
    const locked = selected.length - editable.length;
    return {
      right,
      check: (
        <Checkbox
          aria-label={title + ' · ' + captions[right]}
          disabled={saving || !editable.length}
          checked={total === selected.length}
          indeterminate={!!total && total < selected.length}
          onChange={() =>
            editor.change(
              place,
              togglePermission(values, editable, right, !editable.every((person) => isChecked(values, person, right))),
            )
          }
        >
          {captions[right]}
        </Checkbox>
      ),
      note:
        selected.length === 1
          ? rightDescription(values, selected[0], right, place)
          : 'Разрешено ' + total + ' из ' + selected.length + (locked ? ' · недоступно для изменения ' + locked : ''),
      locked,
    };
  });

  return (
    <>
      {place.kind === 'ved' && place.retired ? (
        <p style={{ margin: 12 }}>Объекта больше нет в каталоге. Можно только убрать сохранённое правило.</p>
      ) : (
        <table aria-label="Действия и итоговый доступ">
          <thead>
            <tr>
              <th scope="col">Право</th>
              <th scope="col">Откуда доступ</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.right}>
                <td>{row.check}</td>
                <td>
                  {row.locked > 0 && <LockOutlined aria-hidden style={{ marginInlineEnd: 6 }} />}
                  {row.note}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {otherRules.length < values.rules.length && (
        <Button type="link" danger disabled={saving} onClick={() => editor.change(place, otherRules)}>
          {selected.length > 1
            ? 'Убрать правила выбранных получателей'
            : place.kind === 'folder' ||
                place.kind === 'pattern' ||
                (place.kind === 'ved' &&
                  !place.retired &&
                  !place.target.startsWith('process:') &&
                  !place.target.startsWith('legacy:'))
              ? 'Вернуть права родителя'
              : place.kind === 'section' && place.companyIds.length
                ? 'Вернуть общее правило'
                : 'Убрать правило'}
        </Button>
      )}
    </>
  );
}

export function AccessRuleEditor({
  journal,
  place,
  editor,
  selection,
}: {
  journal: Journal;
  place: JournalPlace;
  editor: PermissionJournalEditor;
  selection: RuleSelection;
}) {
  const ved = editor.area === 'ved';
  const scope = ved ? 'Процесс' : 'Компания';
  const custom = place.kind === 'folder' && place.area === 'companies' && selection.companyId;
  const shared = custom && place.kind === 'folder' && !journal.singleFolders.has(place.pattern.key);
  const scopeOptions = Array.from(ved ? journal.processes : journal.companies, ([value, label]) => ({ value, label }));
  const { saving, roles, staff, selected, select, drafts } = editor;
  const permissions = journalPermissions(journal, place, drafts);
  const options = (key: keyof typeof groups, subjects?: Recipient[]) => [
    { label: groups[key], value: key, disabled: !subjects?.length },
    ...(subjects ?? []).map((person) => ({ label: person.title, value: subjectId(person) })),
  ];
  return (
    <div className="rule-layout">
      <div className="rule-select">
        <span>{scope}</span>
        <Select
          aria-label={scope}
          showSearch
          optionFilterProp="label"
          disabled={saving}
          value={selection.companyId ?? selection.processId ?? 'global'}
          onChange={editor.changeScope}
          options={[{ label: ved ? 'Все процессы' : 'Все компании', value: 'global' }, ...scopeOptions]}
        />
      </div>
      <div className="rule-select">
        <span>Кому</span>
        <Select
          aria-label="Кому"
          showSearch
          optionFilterProp="label"
          style={{ width: '100%' }}
          placeholder="Выберите роль или сотрудника"
          disabled={saving}
          value={selection.who}
          onChange={(who) => select({ ...selection, who })}
          loading={(!roles.recipients && !roles.error) || (!staff.recipients && !staff.error)}
          options={[
            { label: 'Роли', options: options('roles', roles.recipients) },
            { label: 'Сотрудники', options: options('staff', staff.recipients) },
          ]}
        />
      </div>
      <AccessRuleTree
        key={editor.area}
        active={place}
        journal={journal}
        selection={selection}
        onSelect={select}
        disabled={saving}
        area={editor.area}
        configured={editor.configured}
      />
      <div>
        <div className="rule-box">
          <header aria-live="polite">{place.path.join(' / ')}</header>
          {custom && (
            <div className="rule-hint">
              <strong>Только {journal.companies.get(custom)}</strong>
              <br />
              Изменения затронут эту папку и её содержимое.
              {shared && (
                <div>
                  <Button
                    type="link"
                    style={{ padding: 0 }}
                    disabled={saving}
                    onClick={() => editor.changeScope('global')}
                  >
                    К общему правилу
                  </Button>
                </div>
              )}
            </div>
          )}
          {place.kind === 'ved' && place.target === 'shipments' && (
            <div className="rule-hint">
              Правило действует и для ДТ без ТС. Для связанных ДТ учитываются ограничения каждого ТС.
            </div>
          )}
          {place.paths && place.paths.length > 1 && (
            <div className="rule-hint">Общая ДТ. Правило действует для всех связанных ТС.</div>
          )}
          {selected.length > 0 ? (
            <PermissionRows place={place} values={permissions} editor={editor} />
          ) : (
            <Typography.Paragraph type="secondary" style={{ padding: 14, margin: 0 }}>
              {!selection.who
                ? 'Выберите роль или сотрудника'
                : !roles.recipients || !staff.recipients
                  ? 'Загрузка получателей…'
                  : 'Нет доступных получателей.'}
            </Typography.Paragraph>
          )}
        </div>
        {place.kind === 'pattern' && <p className="rule-note">Для существующих и новых папок по этому пути.</p>}
        {place.kind === 'section' && place.section === 'company' && (
          <p className="rule-note">
            Прежнее правило для файлов и папок прямо в компании. Действует также на «По запросу».
          </p>
        )}
      </div>
    </div>
  );
}
