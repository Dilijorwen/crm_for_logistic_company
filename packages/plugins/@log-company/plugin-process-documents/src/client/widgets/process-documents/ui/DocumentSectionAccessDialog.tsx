/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React from 'react';
import { Alert, Button, Modal, Popconfirm, Space, Spin, theme, Typography } from 'antd';
import { ArrowLeftOutlined, BankOutlined, LockOutlined, TruckOutlined } from '@ant-design/icons';
import type { DocumentSection } from '../../../../contracts/processDocuments';
import type { CatalogItem, ProcessDocumentsApi } from '../../../entities/process-document';
import type { JournalArea } from '../model/permissionJournal';
import { usePermissionJournal } from '../model/usePermissionJournal';
import { AccessRuleJournal } from './AccessRuleJournal';
import { AccessRuleEditor } from './AccessRuleEditor';
import { accessDialogClass } from './accessDialogStyles';

export function DocumentSectionAccessDialog({
  api,
  company,
  initialSection,
  initialArea,
  onClose,
  onSaved,
}: {
  api: ProcessDocumentsApi;
  company?: CatalogItem;
  initialSection?: DocumentSection;
  initialArea?: JournalArea;
  onClose(): void;
  onSaved(): void;
}) {
  const { token } = theme.useToken();
  const editor = usePermissionJournal(api, company && String(company.id), initialSection, initialArea);
  const { journal, result, selection, saving, dirty, roles, staff } = editor;
  const place = selection && journal?.places.get(selection.placeId);
  const save = () =>
    editor.save(() => {
      onSaved();
      onClose();
    });
  const styles = {
    '--journal-border': token.colorBorder,
    '--journal-head': token.colorFillSecondary,
    '--journal-surface': token.colorBgContainer,
    '--journal-hover': token.colorFillTertiary,
    '--journal-line': token.colorBorderSecondary,
    '--journal-quiet': token.colorTextSecondary,
    '--journal-accent': token.colorPrimaryText,
  } as React.CSSProperties;
  return (
    <Modal
      open
      width={920}
      style={{ top: '4vh' }}
      title={
        <Space size={10}>
          {selection ? (
            <Button icon={<ArrowLeftOutlined aria-hidden />} disabled={saving} onClick={editor.back}>
              Назад
            </Button>
          ) : (
            <LockOutlined aria-hidden style={{ color: token.colorTextSecondary }} />
          )}
          Права на документы
        </Space>
      }
      maskClosable={!saving && !dirty}
      keyboard={!saving && !dirty}
      closable={!saving && !dirty}
      onCancel={onClose}
      footer={
        selection || dirty ? (
          <Space wrap>
            {dirty && (
              <>
                <Typography.Text type="secondary" role="status">
                  Изменения не сохранены
                </Typography.Text>
                <Popconfirm
                  title="Отменить все изменения?"
                  okText="Отменить изменения"
                  cancelText="Продолжить"
                  onConfirm={onClose}
                >
                  <Button disabled={saving}>Отмена</Button>
                </Popconfirm>
              </>
            )}
            <Button
              type="primary"
              loading={saving ? { delay: 150 } : false}
              disabled={!dirty || saving}
              onClick={save}
              aria-label={
                Object.keys(editor.drafts).length > 1 || editor.selected.length > 1
                  ? 'Сохранить правила'
                  : 'Сохранить правило'
              }
            >
              Сохранить
            </Button>
          </Space>
        ) : null
      }
    >
      <div className={accessDialogClass} style={styles}>
        {result?.error && (
          <Alert type="error" message={result.error} action={<Button onClick={editor.retry}>Повторить</Button>} />
        )}
        {!result && <Spin aria-label="Загрузка журнала правил" />}
        {journal && (
          <>
            <div className="journal-tabs" role="group" aria-label="Разделы прав">
              <Button
                type="text"
                icon={<BankOutlined aria-hidden />}
                aria-pressed={editor.area === 'companies'}
                disabled={saving}
                onClick={() => editor.changeArea('companies')}
              >
                Компании
              </Button>
              <Button
                type="text"
                icon={<TruckOutlined aria-hidden />}
                aria-pressed={editor.area === 'ved'}
                disabled={saving}
                onClick={() => editor.changeArea('ved')}
              >
                ВЭД
              </Button>
            </div>
            {[roles, staff].map(
              ({ error, retry }, index) =>
                error && (
                  <Alert key={index} type="error" message={error} action={<Button onClick={retry}>Повторить</Button>} />
                ),
            )}
            <AccessRuleJournal key={editor.listArea} journal={journal} editor={editor} />
            {selection && place && (
              <AccessRuleEditor selection={selection} journal={journal} place={place} editor={editor} />
            )}
            {editor.saveError && <Alert type="error" message={editor.saveError} />}
          </>
        )}
      </div>
    </Modal>
  );
}
