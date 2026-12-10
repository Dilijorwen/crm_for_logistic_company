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
  documentSectionPath,
  isCompanyRequestFolder,
  type DocumentFolderDto,
  type DocumentSection,
} from '../../../../contracts/processDocuments';
import { getDocumentErrorText, type CatalogItem, type ProcessDocumentsApi } from '../../../entities/process-document';
import { folderAccessValue } from '../model/permissionMatrix';
import { targetKey, usePermissionEditor, type PermissionTarget } from '../model/usePermissionEditor';
import { DocumentPermissionsMatrix, type PermissionMatrixRow } from './DocumentPermissionsMatrix';

const sections = [
  { section: 'company', title: 'Файлы в корне компании' },
  { section: 'ved', title: 'ВЭД' },
  { section: 'permits', title: 'Разрешительные документы' },
  { section: 'contracts', title: 'Контракты' },
  { section: 'requests', title: 'По запросу' },
] as const;

function parentSections(target: PermissionTarget) {
  const path =
    target.type === 'section'
      ? documentSectionPath(target.section).slice(0, -1)
      : documentSectionPath(isCompanyRequestFolder(target.folder.title) ? 'requests' : 'company');
  return sections.filter(({ section }) => path.includes(section));
}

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
  const targetCompanyId = matching ? undefined : companyId;
  if (initialSection === 'corporate') {
    nodes.push({
      title: 'Учредительные документы',
      target: { type: 'section', section: 'corporate', companyId: targetCompanyId },
    });
  } else if (showRequestDocuments) {
    const index = nodes.findIndex(({ target }) => target.type === 'section' && target.section === 'requests');
    const restrictions = matching
      ? []
      : (result?.folders ?? []).filter((folder) => isCompanyRequestFolder(folder.title) && folder.grants);
    nodes.splice(
      index + 1,
      0,
      ...restrictions.map((folder) => ({
        title: folder.title + ' · ограничения сохранённой папки',
        depth: 1,
        target: { type: 'folder' as const, folder, companyId },
      })),
      {
        title: 'Учредительные документы',
        depth: 1,
        target: { type: 'section', section: 'corporate', companyId: targetCompanyId },
      },
    );
  }
  const editor = usePermissionEditor(
    api,
    nodes.flatMap(({ target }) => [
      target,
      ...parentSections(target).map(({ section }) => ({
        type: 'section' as const,
        section,
        companyId: targetCompanyId,
      })),
    ]),
  );
  const rows: PermissionMatrixRow[] = nodes.map(({ title, target, depth }) => {
    const key = targetKey(target);
    let values = editor.values(key);
    let pending = key;
    for (const parent of parentSections(target)) {
      if (!values) break;
      pending = targetKey({ type: 'section', section: parent.section, companyId: targetCompanyId });
      const rights = editor.values(pending);
      if (!rights) {
        values = undefined;
        break;
      }
      values.constraints = [
        ...(values.constraints ?? []).filter((item) => item.type !== 'section' || item.section !== parent.section),
        {
          type: 'section',
          title: parent.title,
          section: parent.section,
          policies: [{ rules: rights.rules, inherited: rights.inherited ?? [] }],
        },
      ];
    }
    if (values && !matching && target.type === 'section' && target.section === 'corporate') {
      for (const folder of result?.folders ?? []) {
        if (!isCompanyRequestFolder(folder.title) || !folder.grants) continue;
        const state = editor.values(targetKey({ type: 'folder', folder, companyId }));
        const grants = state ? folderAccessValue(folder.grants, state.rules) : folder.grants;
        if (grants) values.constraints?.push({ type: 'folder', title: folder.title, grants });
      }
    }
    const pattern = values?.pattern;
    return {
      key,
      title,
      depth,
      expanded: showRequestDocuments,
      onExpand:
        target.type === 'section' && target.section === 'requests'
          ? () => setShowRequestDocuments((open) => !open)
          : undefined,
      values,
      error: editor.errors[pending],
      reload: () => editor.retry(pending),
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
