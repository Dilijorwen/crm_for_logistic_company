/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React from 'react';
import { Alert, Badge, Button, Modal, Popconfirm, Space, Spin, Typography } from 'antd';
import { PlusOutlined } from '@ant-design/icons';
import type { DocumentSection } from '../../../../contracts/processDocuments';
import type { CatalogItem, ProcessDocumentsApi } from '../../../entities/process-document';
import { subjectId } from '../model/permissionJournal';
import { recipientTitle, usePermissionJournal } from '../model/usePermissionJournal';
import { AccessRuleJournal } from './AccessRuleJournal';
import { AccessRuleEditor } from './AccessRuleEditor';

export function DocumentSectionAccessDialog({
  api,
  company,
  initialSection,
  onClose,
  onSaved,
}: {
  api: ProcessDocumentsApi;
  company?: CatalogItem;
  initialSection?: DocumentSection;
  onClose(): void;
  onSaved(): void;
}) {
  const editor = usePermissionJournal(api, company && String(company.id), initialSection);
  const { journal, result, selection, saving, dirty, recipients, tabs, roles, staff } = editor;
  const place = selection && journal?.places.get(selection.placeId);
  const editing = place?.rules.some((rule) => subjectId(rule) === selection?.who);
  const save = () =>
    editor.save(() => {
      onSaved();
      onClose();
    });
  const title = selection ? (editing ? 'Изменить правило' : 'Новое правило') : 'Журнал правил';
  const activeCompanyId = selection ? selection.companyId : editor.filter;
  const activeCompany = activeCompanyId
    ? journal?.companies.get(activeCompanyId) ?? (String(company?.id) === activeCompanyId ? company?.title : undefined)
    : undefined;
  const cancel = (
    <Button disabled={saving} onClick={dirty ? undefined : onClose}>
      {selection || dirty ? 'Отмена' : 'Закрыть'}
    </Button>
  );
  return (
    <Modal
      open
      width={1040}
      style={{ top: '5vh' }}
      title={'Права на документы · ' + (activeCompany ?? 'Все компании')}
      maskClosable={!saving && !dirty}
      keyboard={!saving && !dirty}
      closable={!saving && !dirty}
      onCancel={onClose}
      footer={
        <Space wrap>
          {dirty && <Typography.Text role="status">Изменения не сохранены</Typography.Text>}
          {dirty ? (
            <Popconfirm
              title="Отменить все изменения?"
              okText="Отменить изменения"
              cancelText="Продолжить"
              onConfirm={onClose}
            >
              {cancel}
            </Popconfirm>
          ) : (
            cancel
          )}
          {(selection || dirty) && (
            <Button type="primary" loading={saving} disabled={!dirty} onClick={save}>
              {Object.keys(editor.drafts).length > 1 || editor.selected.length > 1
                ? 'Сохранить правила'
                : 'Сохранить правило'}
            </Button>
          )}
        </Space>
      }
    >
      <Space direction="vertical" size="middle" style={{ width: '100%' }}>
        {result?.error && (
          <Alert type="error" message={result.error} action={<Button onClick={editor.retry}>Повторить</Button>} />
        )}
        {!result && <Spin aria-label="Загрузка журнала правил" />}
        {journal && (
          <>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: 8,
              }}
            >
              <Space wrap>
                {selection && (
                  <>
                    <Button
                      type="link"
                      style={{ padding: 0 }}
                      disabled={saving}
                      onClick={() => editor.select(undefined)}
                    >
                      Журнал правил
                    </Button>{' '}
                    /{' '}
                  </>
                )}
                <Typography.Title level={4} style={{ margin: 0 }}>
                  {title}
                </Typography.Title>
              </Space>
              <Button
                icon={<PlusOutlined />}
                type={selection ? 'default' : 'primary'}
                onClick={editor.add}
                disabled={saving}
              >
                {selection ? 'Ещё правило' : 'Добавить правило'}
              </Button>
            </div>
            {selection && tabs.length > 0 && (
              <div
                role="group"
                aria-label="Правила в этом окне"
                style={{ display: 'flex', flexWrap: 'wrap', gap: 6, maxHeight: '20vh', overflowY: 'auto', padding: 4 }}
              >
                {tabs.map((tab) => {
                  const item = journal.places.get(tab.placeId);
                  if (!item || !tab.who) return null;
                  const scope = tab.companyId ? journal.companies.get(tab.companyId) : 'Все компании';
                  const selected = selection?.placeId === tab.placeId && selection.who === tab.who;
                  return (
                    <Button
                      key={JSON.stringify([tab.placeId, tab.who])}
                      aria-pressed={selected}
                      disabled={saving}
                      type={selected ? 'primary' : 'default'}
                      style={{ maxWidth: '100%', height: 'auto', whiteSpace: 'normal', overflowWrap: 'anywhere' }}
                      onClick={() => editor.select(tab)}
                      title={scope + ' / ' + item.path.join(' / ')}
                    >
                      {item.path[item.path.length - 1]} · {recipientTitle(tab.who, recipients)}
                      {tab.changed && <Badge status="warning" aria-label="Изменено" />}
                    </Button>
                  );
                })}
              </div>
            )}
            {[roles, staff].map(
              ({ error, retry }, index) =>
                error && (
                  <Alert key={index} type="error" message={error} action={<Button onClick={retry}>Повторить</Button>} />
                ),
            )}
            {selection && place ? (
              <AccessRuleEditor selection={selection} journal={journal} place={place} editor={editor} />
            ) : (
              <AccessRuleJournal journal={journal} editor={editor} />
            )}
            {editor.saveError && <Alert type="error" message={editor.saveError} />}
          </>
        )}
      </Space>
    </Modal>
  );
}
