/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React, { useEffect, useState } from 'react';
import { Alert, Button, Modal, Select, Space, Spin, Typography } from 'antd';
import {
  isCompanyRequestFolder,
  type DocumentFolderDto,
  type DocumentSection,
} from '../../../../contracts/processDocuments';
import { getDocumentErrorText, type CatalogItem, type ProcessDocumentsApi } from '../../../entities/process-document';
import { folderAccessValue } from '../model/permissionMatrix';
import { targetKey, usePermissionEditor, type PermissionTarget } from '../model/usePermissionEditor';
import { DocumentPermissionsMatrix, type PermissionMatrixRow } from './DocumentPermissionsMatrix';

const sections = [
  { section: 'ved', title: 'ВЭД' },
  { section: 'permits', title: 'Разрешительные документы' },
  { section: 'contracts', title: 'Контракты' },
  { section: 'requests', title: 'По запросу' },
] as const;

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
  const companyId = company?.id;
  const [matching, setMatching] = useState(!company);
  const [showRequestDocuments, setShowRequestDocuments] = useState(false);
  const [result, setResult] = useState<{ folders?: DocumentFolderDto[]; error?: string }>();
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (initialSection && initialSection !== 'requests') return;
    let active = true;
    setResult(undefined);
    const load: Promise<DocumentFolderDto[]> =
      companyId == null
        ? api.listCompanyFolderPatterns()
        : api.list({ companyId, companyArea: 'company' }, null).then((value) => value.folders);
    load
      .then((folders) => {
        if (active) setResult({ folders });
      })
      .catch((reason) => {
        if (active) setResult({ error: getDocumentErrorText(reason, 'Не удалось загрузить папки компаний.') });
      });
    return () => {
      active = false;
    };
  }, [api, companyId, initialSection, retry]);

  const nodes: { title: string; target: PermissionTarget; depth?: number }[] = [
    ...sections
      .filter(({ section }) => !initialSection || section === initialSection)
      .map(({ section, title }) => ({
        title,
        target: { type: 'section' as const, section, companyId: matching ? undefined : companyId },
      })),
    ...(!initialSection ? result?.folders ?? [] : [])
      .filter(({ title }) => !isCompanyRequestFolder(title))
      .map((folder) => ({
        title: folder.title,
        target: matching ? { type: 'pattern' as const, folder } : { type: 'folder' as const, folder, companyId },
      })),
  ];
  if (initialSection === 'requests' && showRequestDocuments && !matching) {
    for (const folder of result?.folders ?? []) {
      if (isCompanyRequestFolder(folder.title) && folder.grants)
        nodes.push({
          title: folder.title + ' · ограничения сохранённой папки',
          depth: 1,
          target: { type: 'folder', folder, companyId },
        });
    }
  }
  if (initialSection === 'corporate' || (initialSection === 'requests' && showRequestDocuments))
    nodes.push({
      title: 'Учредительные документы',
      depth: initialSection === 'requests' ? 1 : 0,
      target: { type: 'section', section: 'corporate', companyId: matching ? undefined : companyId },
    });
  const editor = usePermissionEditor(
    api,
    nodes.map(({ target }) => target),
  );
  const rows: PermissionMatrixRow[] = nodes.map(({ title, target, depth }) => {
    const key = targetKey(target);
    const values = editor.values(key);
    if (values && initialSection === 'requests' && depth === 1) {
      const parent = editor.values(
        targetKey({ type: 'section', section: 'requests', companyId: matching ? undefined : companyId }),
      );
      if (parent) {
        values.constraints = [
          ...(values.constraints ?? []),
          {
            type: 'section',
            title: 'По запросу',
            section: 'requests',
            policies: [{ rules: parent.rules, inherited: parent.inherited ?? [] }],
          },
        ];
      }
      if (!matching && target.type === 'section') {
        for (const folder of result?.folders ?? []) {
          if (!isCompanyRequestFolder(folder.title) || !folder.grants) continue;
          const state = editor.values(targetKey({ type: 'folder', folder, companyId }));
          const grants = state ? folderAccessValue(folder.grants, state.rules) : folder.grants;
          if (grants) values.constraints?.push({ type: 'folder', title: folder.title, grants });
        }
      }
    }
    const pattern = values?.pattern;
    return {
      key,
      title,
      depth,
      expanded: showRequestDocuments,
      onExpand:
        initialSection === 'requests' && target.type === 'section' && target.section === 'requests'
          ? () => setShowRequestDocuments((open) => !open)
          : undefined,
      values,
      error: editor.errors[key],
      reload: () => editor.retry(key),
      note: pattern ? 'Совпадений ' + pattern.matchCount + ' · ' + pattern.ownerLabel : undefined,
      matches: pattern?.matches,
    };
  });
  return (
    <Modal
      open
      width={820}
      title={'Права на документы · ' + (company?.title ?? 'Все компании')}
      okText="Сохранить права"
      cancelText="Закрыть"
      confirmLoading={editor.saving}
      okButtonProps={{ disabled: !editor.dirty }}
      cancelButtonProps={{ disabled: editor.saving }}
      closable={!editor.saving}
      maskClosable={!editor.saving}
      keyboard={!editor.saving}
      onCancel={onClose}
      onOk={() =>
        editor.save(() => {
          onSaved();
          onClose();
        })
      }
    >
      <Space direction="vertical" style={{ width: '100%' }}>
        <Typography.Text type="secondary">
          {company ? 'Папки первого уровня компании' : 'Типовые права для всех компаний'}
        </Typography.Text>
        {editor.saveError && <Alert type="error" message={editor.saveError} />}
        {(!initialSection || initialSection === 'requests') && result?.error && (
          <Alert
            type="error"
            message={result.error}
            action={<Button onClick={() => setRetry((old) => old + 1)}>Повторить</Button>}
          />
        )}
        {(!initialSection || initialSection === 'requests') && !result && (
          <Spin aria-label="Загрузка пользовательских папок" />
        )}
        <DocumentPermissionsMatrix
          rows={rows}
          onChange={editor.change}
          disabled={editor.saving}
          scopePicker={
            company && (
              <Select
                aria-label="Применить к"
                value={matching ? 'matching' : 'local'}
                disabled={editor.saving}
                onChange={(value) => setMatching(value === 'matching')}
                options={[
                  { value: 'local', label: 'Только эта компания' },
                  { value: 'matching', label: 'Однотипные папки во всех компаниях' },
                ]}
              />
            )
          }
        />
        {matching && (
          <Typography.Text type="secondary">
            Правила действуют и на будущие папки в том же месте структуры.
          </Typography.Text>
        )}
        {editor.dirty && <Typography.Text role="status">Изменения не сохранены</Typography.Text>}
      </Space>
    </Modal>
  );
}
