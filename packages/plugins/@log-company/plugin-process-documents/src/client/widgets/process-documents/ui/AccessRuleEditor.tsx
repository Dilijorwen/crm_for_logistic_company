/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React from 'react';
import { Button, Checkbox, Col, Row, Select, Space, Table, theme, Typography } from 'antd';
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
import { placeScope, subjectId, type Journal, type JournalPlace } from '../model/permissionJournal';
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
    return state + ' для всех компаний';
  }
  if (values.allFiles && isChecked(values, person, right)) {
    const granted = (rule: (typeof values.rules)[number]) =>
      rule.rights[right] &&
      (subjectId(rule) === subjectId(person) || (rule.kind === 'role' && person.roles.includes(rule.subject)));
    if (values.allFiles.local.some(granted)) return 'Унаследовано от компании';
    if (values.allFiles.common.some(granted)) return 'Разрешено для всех компаний';
  }
  if ((right === 'download' || right === 'write') && place.kind === 'section' && isChecked(values, person, right)) {
    return 'Разрешено ранее';
  }
  if (place.kind !== 'section' && isChecked(values, person, right)) {
    return 'Унаследовано от «' + (place.path[place.path.length - 2] ?? 'Компания') + '»';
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
      title: captions[right],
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
        />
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
      <Table
        aria-label="Действия и итоговый доступ"
        size="small"
        rowKey="right"
        pagination={false}
        dataSource={rows}
        columns={[
          { title: 'Право', dataIndex: 'title' },
          { title: 'Доступ', dataIndex: 'check', align: 'center', width: 80 },
          {
            title: 'Откуда доступ',
            render: (_, row) => (
              <Space size={5}>
                {row.locked > 0 && <LockOutlined />}
                {row.note}
              </Space>
            ),
          },
        ]}
      />
      <Typography.Text type="secondary">
        {place.kind === 'section' && place.section === 'ved'
          ? 'Загрузка через таможенное оформление.'
          : place.kind === 'section' && place.section === 'contracts'
            ? 'В файловом менеджере загрузка доступна только в папках доп. соглашений.'
            : place.kind === 'section' && place.section === 'permits'
              ? 'Загрузка через карточку разрешительного документа.'
              : 'Загрузка и скачивание настраиваются отдельно.'}{' '}
        {place.kind !== 'section' && 'Снимите галочку, чтобы ограничить доступ. Верните её, чтобы снять ограничение.'}
      </Typography.Text>
      {otherRules.length < values.rules.length && (
        <Button type="link" danger disabled={saving} onClick={() => editor.change(place, otherRules)}>
          {selected.length > 1 ? 'Убрать правила выбранных получателей' : 'Убрать правило'}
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
  const { token } = theme.useToken();
  const { saving, roles, staff, selected, select, drafts } = editor;
  const permissions = journalPermissions(journal, place, drafts);
  const options = (key: keyof typeof groups, subjects?: Recipient[]) => [
    { label: groups[key], value: key, disabled: !subjects?.length },
    ...(subjects ?? []).map((person) => ({ label: person.title, value: subjectId(person) })),
  ];
  return (
    <Row gutter={[20, 16]}>
      <Col xs={24} md={10}>
        <AccessRuleTree active={place} journal={journal} selection={selection} onSelect={select} disabled={saving} />
      </Col>
      <Col xs={24} md={14}>
        <Space direction="vertical" size={10} style={{ width: '100%' }}>
          <Typography.Text strong>Кому</Typography.Text>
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
          <div
            aria-live="polite"
            style={{
              padding: 12,
              border: '1px solid ' + token.colorBorderSecondary,
              borderRadius: token.borderRadius,
              background: token.colorFillAlter,
            }}
          >
            <Typography.Text strong>{place.path.join(' / ')}</Typography.Text>
            <br />
            <Typography.Text type="secondary">
              {place.kind === 'section' && place.section === 'allFiles'
                ? place.companyIds.length
                  ? 'Все файлы и папки этой компании, включая новые.'
                  : 'Все файлы и папки во всех компаниях, включая новые компании.'
                : placeScope(journal, place)}
              {place.kind === 'pattern' && <> · Для существующих и новых папок по этому пути.</>}
              {place.kind === 'folder' && <> · ID папки {place.folder.id}</>}
              {place.kind === 'section' && place.section === 'company' && (
                <>
                  <br />
                  Файлы и пользовательские папки прямо в компании. Доступ также нужен для «По запросу».
                </>
              )}
              {place.kind === 'pattern' && place.pattern.owner === 'shipment' && (
                <>
                  <br />
                  Включая поставки без ТС.
                </>
              )}
            </Typography.Text>
          </div>
          {selected.length > 0 ? (
            <PermissionRows place={place} values={permissions} editor={editor} />
          ) : (
            selection.who && <Typography.Text type="secondary">Нет доступных получателей.</Typography.Text>
          )}
        </Space>
      </Col>
    </Row>
  );
}
