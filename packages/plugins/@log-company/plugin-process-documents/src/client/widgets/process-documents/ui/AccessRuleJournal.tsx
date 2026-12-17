/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React, { useMemo } from 'react';
import { Button, Input, Select, Space, Table, Typography } from 'antd';
import { EditOutlined, SearchOutlined } from '@ant-design/icons';
import type { DocumentAccessRule } from '../../../../contracts/processDocuments';
import { inScope, placeScope, subjectId, type Journal, type JournalPlace } from '../model/permissionJournal';
import { recipientTitle, type PermissionJournalEditor } from '../model/usePermissionJournal';

type Row = { key: string; places: JournalPlace[]; rule: DocumentAccessRule; name: string; scope: string };
export function AccessRuleJournal({ editor, journal }: { editor: PermissionJournalEditor; journal: Journal }) {
  const { recipients, filter, drafts } = editor;
  const [query, setQuery] = React.useState('');
  const rows = useMemo(() => {
    const result = new Map<string, Row>();
    const search = query.trim().toLowerCase();
    for (const place of journal.places.values()) {
      if (filter !== 'everything' && !inScope(place) && (filter === 'global' || !inScope(place, filter))) continue;
      const current = drafts[place.id] ?? place.rules;
      const removed = drafts[place.id]
        ? place.rules.filter((before) => !current.some((after) => subjectId(after) === subjectId(before)))
        : [];
      for (const rule of [...current, ...removed]) {
        const name = recipientTitle(subjectId(rule), recipients);
        const scope = placeScope(journal, place);
        if (search && ![...place.path, name, scope].join(' / ').toLowerCase().includes(search)) continue;
        const key = JSON.stringify([
          place.companyIds,
          place.kind === 'folder' && !place.companyIds.length,
          subjectId(rule),
        ]);
        const group = result.get(key);
        if (group) group.places.push(place);
        else result.set(key, { key, places: [place], rule, name, scope });
      }
    }
    return Array.from(result.values());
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
          { title: 'Где действует', dataIndex: 'scope', width: '25%' },
          {
            title: 'Папки',
            render: (_, { places }) => (
              <Typography.Text>{places.map((item) => item.path.join(' / ')).join(', ')}</Typography.Text>
            ),
          },
          {
            title: '',
            width: 130,
            render: (_, { places: [place], rule, name }) => (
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
