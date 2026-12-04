/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React from 'react';
import { Alert, Button, Checkbox, Select, Space, Spin, Table, Tooltip, Typography } from 'antd';
import { DownOutlined, FolderOutlined, LockOutlined, RightOutlined } from '@ant-design/icons';
import type { DocumentAccessRule, DocumentRight } from '../../../../contracts/processDocuments';
import {
  editableDocumentRights,
  isChecked,
  isEditable,
  restriction,
  togglePermission,
  type PermissionValues,
} from '../model/permissionMatrix';
import { allRecipients, usePermissionRecipients } from '../model/usePermissionRecipients';

export type PermissionMatrixRow = {
  key: string;
  title: string;
  depth?: number;
  expanded?: boolean;
  onExpand?: () => void;
  values?: PermissionValues;
  note?: string;
  matches?: string[];
  error?: string;
  reload?: () => void;
};
const captions = { read: 'Просмотр', rename: 'Переименование', delete: 'Удаление' } as const;

export function DocumentPermissionsMatrix({
  rows,
  onChange,
  disabled,
  scopePicker,
}: {
  rows: PermissionMatrixRow[];
  onChange: (key: string, rules: DocumentAccessRule[]) => void;
  disabled: boolean;
  scopePicker?: React.ReactNode;
}) {
  const subjects = usePermissionRecipients();
  const everyone = subjects.kind === 'role' ? 'Все роли' : 'Все сотрудники';
  const selected = (subjects.recipients ?? []).filter(
    ({ subject }) => subjects.selection === allRecipients || subjects.selection === 'id:' + subject,
  );
  function toggle(row: PermissionMatrixRow, right: DocumentRight, allow: boolean) {
    if (row.values) onChange(row.key, togglePermission(row.values, selected, right, allow));
  }
  return (
    <Space direction="vertical" style={{ width: '100%' }}>
      <Space wrap>
        <Select
          aria-label="Кому"
          value={subjects.kind}
          disabled={disabled}
          options={[
            { value: 'role', label: 'Роль' },
            { value: 'user', label: 'Сотрудник' },
          ]}
          onChange={subjects.setKind}
        />
        <Select
          aria-label={subjects.kind === 'role' ? 'Выбор роли' : 'Выбор сотрудника'}
          showSearch
          optionFilterProp="label"
          style={{ minWidth: 180, maxWidth: '100%' }}
          value={subjects.selection}
          onChange={subjects.setSelection}
          disabled={disabled}
          loading={!subjects.recipients && !subjects.error}
          options={[
            { value: allRecipients, label: everyone },
            ...(subjects.recipients ?? []).map(({ subject, title }) => ({ value: 'id:' + subject, label: title })),
          ]}
        />
        {scopePicker}
      </Space>
      {subjects.error && (
        <Alert type="error" message={subjects.error} action={<Button onClick={subjects.retry}>Повторить</Button>} />
      )}
      <Table<PermissionMatrixRow>
        aria-label="Права выбранных получателей"
        size="small"
        rowKey="key"
        locale={{ emptyText: 'Папок нет' }}
        pagination={false}
        dataSource={rows}
        scroll={{ x: 'max-content' }}
        columns={[
          {
            title: 'Папка',
            dataIndex: 'title',
            render: (title: string, row) => {
              const values = row.values;
              const legacyWrite =
                values &&
                selected.some((subject) => isChecked(values, subject, 'read') && !isChecked(values, subject, 'write'));
              const restricted =
                values && legacyWrite
                  ? selected.map((subject) => restriction(values, subject, 'write')).find(Boolean)
                  : undefined;

              return (
                <Space direction="vertical" size={0} style={{ paddingInlineStart: (row.depth ?? 0) * 16 }}>
                  <Space size={4}>
                    {row.onExpand && (
                      <Button
                        size="small"
                        type="text"
                        aria-expanded={!!row.expanded}
                        aria-label={(row.expanded ? 'Свернуть ' : 'Раскрыть ') + title}
                        icon={row.expanded ? <DownOutlined /> : <RightOutlined />}
                        onClick={row.onExpand}
                      />
                    )}
                    <FolderOutlined />
                    {title}
                  </Space>
                  {legacyWrite && (
                    <Typography.Text type="secondary">
                      {restricted
                        ? 'Загрузка ограничена в «' + restricted.title + '».'
                        : 'Ранее запрещена загрузка. Чтобы разрешить её, снимите и снова установите «Просмотр».'}
                    </Typography.Text>
                  )}
                  {row.note && <Typography.Text type="secondary">{row.note}</Typography.Text>}
                  {row.matches?.length ? (
                    <details>
                      <summary>Примеры совпадений</summary>
                      <ul>
                        {row.matches.map((path, i) => (
                          <li key={i}>{path}</li>
                        ))}
                      </ul>
                    </details>
                  ) : null}
                  {row.error && (
                    <Alert
                      type="error"
                      message={row.error}
                      action={
                        <Button size="small" onClick={row.reload}>
                          Повторить
                        </Button>
                      }
                    />
                  )}
                </Space>
              );
            },
          },
          ...editableDocumentRights.map((right) => {
            const editableRows = rows.filter(
              ({ values }) => values && selected.some((subject) => isEditable(values, subject, right)),
            );
            const ready = rows.every(({ values }) => values !== undefined) && !!subjects.recipients;
            const editableCells = editableRows.flatMap(({ values }) =>
              values
                ? selected.filter((s) => isEditable(values, s, right)).map((s) => isChecked(values, s, right))
                : [],
            );
            const all = editableCells.length > 0 && editableCells.every(Boolean);
            return {
              key: right,
              align: 'center' as const,
              title: (
                <Space size={4}>
                  {captions[right]}
                  <Checkbox
                    aria-label={captions[right] + ' для всех показанных папок'}
                    disabled={disabled || !ready || !editableCells.length}
                    checked={all}
                    indeterminate={!all && editableCells.some(Boolean)}
                    onChange={(event) => {
                      for (const row of editableRows) toggle(row, right, event.target.checked);
                    }}
                  />
                </Space>
              ),
              render: (_: unknown, row: PermissionMatrixRow) => {
                if (!row.values) return row.error ? '—' : <Spin size="small" />;
                const values = row.values;
                const available = selected.filter((person) => isEditable(values, person, right));
                const checks = selected.map((person) => isChecked(values, person, right));
                const allChecked = !!checks.length && checks.every(Boolean);
                const denied = selected.map((person) => restriction(values, person, right)).find(Boolean);
                const reason = denied
                  ? 'Ограничено в ' + (denied.type === 'folder' ? 'папке' : 'разделе') + ' «' + denied.title + '»'
                  : undefined;
                return (
                  <Tooltip
                    title={
                      reason ||
                      (!available.length && selected.some(({ roles }) => roles.includes('root'))
                        ? 'У системного администратора полный доступ'
                        : undefined)
                    }
                  >
                    <span>
                      <Checkbox
                        aria-label={row.title + ' · ' + captions[right]}
                        checked={allChecked}
                        indeterminate={!allChecked && checks.some(Boolean)}
                        disabled={disabled || !available.length}
                        onChange={() =>
                          toggle(row, right, !available.every((person) => isChecked(values, person, right)))
                        }
                      />
                      {reason && <LockOutlined aria-label={reason} />}
                    </span>
                  </Tooltip>
                );
              },
            };
          }),
        ]}
      />
      <Typography.Text type="secondary">
        Просмотр включает загрузку там, где она доступна. Замок показывает ограничение родительской папки.
      </Typography.Text>
    </Space>
  );
}
