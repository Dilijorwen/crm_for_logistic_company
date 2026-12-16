/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React, { useMemo } from 'react';
import { Button, Input, Select, Space, Table, Tag, Typography } from 'antd';
import { EditOutlined, SearchOutlined } from '@ant-design/icons';
import type { DocumentAccessRule } from '../../../../contracts/processDocuments';
import { editableDocumentRights } from '../model/permissionMatrix';
import { inScope, placeScope, subjectId, type Journal, type JournalPlace } from '../model/permissionJournal';
import { recipientTitle, type PermissionJournalEditor } from '../model/usePermissionJournal';

type Row = { key: string; place: JournalPlace; rule: DocumentAccessRule; name: string; scope: string };
export const captions = { read: 'Просмотр', rename: 'Переименование', delete: 'Удаление' } as const;

function RuleTags({ rights }: Pick<DocumentAccessRule, 'rights'>) {
  return (
    <Space wrap size={[0, 4]}>
      {editableDocumentRights.map(
        (right) =>
          rights[right] !== undefined && (
            <Tag key={right} color={rights[right] ? 'success' : 'error'}>
              {rights[right] ? 'Разрешено' : 'Запрещено'} · {captions[right].toLowerCase()}
            </Tag>
          ),
      )}
      {rights.write === false && rights.read !== false && <Tag color="warning">Прежний запрет загрузки</Tag>}
      {rights.write === true && rights.read === undefined && <Tag>Прежнее разрешение загрузки</Tag>}
    </Space>
  );
}

export function AccessRuleJournal({ editor, journal }: { editor: PermissionJournalEditor; journal: Journal }) {
  const { recipients, filter, drafts } = editor;
  const [query, setQuery] = React.useState('');
  const rows = useMemo(() => {
    const result: Row[] = [];
    const search = query.trim().toLowerCase();
    for (const place of journal.places.values()) {
      if (filter !== 'everything' && !inScope(place) && (filter === 'global' || !inScope(place, filter))) continue;
      for (const rule of drafts[place.id] ?? place.rules) {
        const name = recipientTitle(subjectId(rule), recipients);
        const scope = placeScope(journal, place);
        if (search && ![...place.path, name, scope].join(' / ').toLowerCase().includes(search)) continue;
        result.push({ key: JSON.stringify([place.id, subjectId(rule)]), place, rule, name, scope });
      }
    }
    return result;
  }, [journal, filter, recipients, query, drafts]);

  return (
    <Space direction="vertical" size="middle" style={{ width: '100%' }}>
      <Space wrap>
        <Select
          aria-label="Показать правила"
          style={{ width: 275, maxWidth: '75vw' }}
          showSearch
          optionFilterProp="label"
          value={filter}
          onChange={editor.setFilter}
          options={[
            { value: 'everything', label: 'Все правила' },
            { value: 'global', label: 'Все компании · общие правила' },
            ...Array.from(journal.companies, ([value, label]) => ({ value, label })),
          ]}
        />
        <Input
          aria-label="Поиск по правилам"
          prefix={<SearchOutlined />}
          value={query}
          allowClear
          placeholder="Папка, роль или сотрудник"
          style={{ width: 260, maxWidth: '75vw' }}
          onChange={(event) => setQuery(event.target.value)}
        />
        {filter !== 'everything' && filter !== 'global' && (
          <Typography.Text type="secondary">Включая общие правила</Typography.Text>
        )}
      </Space>
      <Table<Row>
        aria-label="Правила доступа"
        size="small"
        dataSource={rows}
        scroll={{ x: 780, y: '46vh' }}
        locale={{ emptyText: query ? 'Совпадений нет' : 'В этой области пока нет правил' }}
        pagination={{ hideOnSinglePage: true, pageSize: 50, showSizeChanger: false }}
        columns={[
          {
            title: 'Папка',
            width: '36%',
            render: (_, { place, scope }) => (
              <Space direction="vertical" size={0}>
                <Typography.Text strong>{place.path.join(' / ')}</Typography.Text>
                <Typography.Text type="secondary">
                  {scope}
                  {place.count != null && ' · ' + folderCount(place.count)}
                </Typography.Text>
              </Space>
            ),
          },
          {
            title: 'Кому',
            dataIndex: 'name',
            width: '19%',
            render: (name, { rule }) => (
              <Space direction="vertical" size={0}>
                {name}
                <Typography.Text type="secondary">{rule.kind === 'role' ? 'Роль' : 'Сотрудник'}</Typography.Text>
              </Space>
            ),
          },
          { title: 'Права', render: (_, { rule }) => <RuleTags rights={rule.rights} /> },
          {
            title: '',
            width: 130,
            render: (_, { place, rule, name }) => (
              <Button
                icon={<EditOutlined />}
                aria-label={'Изменить правило для ' + place.path.join(' / ') + ' · ' + name}
                disabled={editor.saving}
                onClick={() =>
                  editor.select({
                    companyId: place.companyIds.includes(filter) ? filter : place.companyIds[0],
                    placeId: place.id,
                    who: subjectId(rule),
                  })
                }
              >
                Изменить
              </Button>
            ),
          },
        ]}
      />
    </Space>
  );
}
const numbers = new Intl.PluralRules('ru');
export function folderCount(count: number) {
  const form = numbers.select(count);
  return count + ' ' + (form === 'one' ? 'папка' : form === 'few' ? 'папки' : 'папок');
}
