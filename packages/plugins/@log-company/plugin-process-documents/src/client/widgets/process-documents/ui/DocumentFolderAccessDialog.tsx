/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React, { useState } from 'react';
import { Alert, Button, Modal, Select, Space, Typography } from 'antd';
import type {
  DocumentFolderDto,
  DocumentIdentifier,
  DocumentRequestScope,
  FolderAccess,
} from '../../../../contracts/processDocuments';
import { type ProcessDocumentsApi } from '../../../entities/process-document';
import { usePermissionFolderTree } from '../model/usePermissionFolderTree';
import { folderAccessValue } from '../model/permissionMatrix';
import { targetKey, usePermissionEditor, type PermissionTarget } from '../model/usePermissionEditor';
import { DocumentPermissionsMatrix, type PermissionMatrixRow } from './DocumentPermissionsMatrix';

type Props = {
  folder: DocumentFolderDto;
  api: ProcessDocumentsApi;
  companyId?: DocumentIdentifier;
  virtualParentId?: DocumentIdentifier | null;
  scope?: DocumentRequestScope;
  ownerRoot?: boolean;
  path?: string;
  onSave?: (grants: FolderAccess | null) => Promise<void>;
  onPatternSaved?: () => void | Promise<void>;
  onClose: () => void;
};

export function DocumentFolderAccessDialog({
  folder,
  api,
  companyId,
  virtualParentId,
  path,
  onSave,
  onClose,
  onPatternSaved,
  scope,
  ownerRoot,
}: Props) {
  const virtual = String(folder.id).startsWith('virtual-folder:');
  const [matching, setMatching] = useState(false);
  const tree = usePermissionFolderTree(api, scope, ownerRoot ? String(folder.id) : undefined);
  const { expanded, children, errors: listingErrors } = tree;

  const nodes: { folder: DocumentFolderDto; parents: DocumentFolderDto[]; target: PermissionTarget }[] = [];
  function visit(item: DocumentFolderDto, parents: DocumentFolderDto[]) {
    const target: PermissionTarget = matching
      ? { type: 'pattern', folder: item }
      : { type: 'folder', folder: item, companyId, virtualParentId };
    nodes.push({ folder: item, parents, target });
    if (expanded[item.id]) for (const child of children[item.id] ?? []) visit(child, [...parents, item]);
  }
  if (ownerRoot) {
    for (const root of children[folder.id] ?? []) visit(root, []);
  } else visit(folder, []);
  const editor = usePermissionEditor(
    api,
    nodes.map(({ target }) => target),
    onSave,
  );
  const rows: PermissionMatrixRow[] = nodes.map(({ folder: item, parents, target }) => {
    const key = targetKey(target);
    const values = editor.values(key);
    // Include restrictions newly made in this draft before they exist in the parent's server policy.
    if (values) {
      const parentRestrictions = [...parents, ...(!matching ? [item] : [])].flatMap((parent) => {
        const candidates = ['pattern:' + parent.id, ...(!matching && parent !== item ? ['folder:' + parent.id] : [])];
        return candidates.flatMap((id) => {
          const state = editor.values(id);
          if (!state) return [];
          const grants = folderAccessValue(id.startsWith('pattern:') ? null : parent.grants, state.rules);
          return grants ? [{ type: 'folder' as const, title: parent.title, grants }] : [];
        });
      });
      values.constraints = [...(values.constraints ?? []), ...parentRestrictions];
    }
    const pattern = values?.pattern;
    const isOpen = expanded[item.id];
    const childrenError = listingErrors[item.id];
    return {
      key,
      title: item.title,
      depth: parents.length,
      values,
      expanded: isOpen,
      onExpand: scope && !virtual && children[item.id]?.length !== 0 ? () => tree.toggle(item) : undefined,
      note: pattern
        ? 'Совпадений ' + pattern.matchCount + ' · ' + pattern.ownerLabel
        : isOpen && !children[item.id] && !childrenError
          ? 'Загрузка подпапок…'
          : undefined,
      matches: pattern?.matches,
      error: editor.errors[key] || childrenError,
      reload: () => {
        if (editor.errors[key]) editor.retry(key);
        if (childrenError) tree.reload(String(item.id));
      },
    };
  });
  const knownOwner =
    scope && 'runId' in scope && scope.runId != null
      ? 'во всех рейсах'
      : scope?.shipmentId != null
        ? 'во всех поставках'
        : scope && 'companyArea' in scope && scope.companyArea === 'company'
          ? 'во всех компаниях'
          : undefined;
  const ownerLabel = editor.entries['pattern:' + folder.id]?.pattern?.ownerLabel ?? knownOwner;
  return (
    <Modal
      open
      width={820}
      title={'Права папки «' + folder.title + '»'}
      okText="Сохранить права"
      cancelText="Отмена"
      confirmLoading={editor.saving}
      okButtonProps={{ disabled: !editor.dirty }}
      cancelButtonProps={{ disabled: editor.saving }}
      closable={!editor.saving}
      maskClosable={!editor.saving}
      keyboard={!editor.saving}
      onOk={() =>
        editor.save(async () => {
          if (!virtual) await onPatternSaved?.();
          onClose();
        })
      }
      onCancel={onClose}
    >
      <Space direction="vertical" style={{ width: '100%' }}>
        {path && <Typography.Text strong>{path}</Typography.Text>}
        {!virtual && !ownerRoot && <Typography.Text type="secondary">ID папки: {folder.id}</Typography.Text>}
        {ownerRoot && listingErrors[folder.id] && (
          <Alert
            type="error"
            message={listingErrors[folder.id]}
            action={<Button onClick={() => tree.reload(String(folder.id))}>Повторить</Button>}
          />
        )}
        {ownerRoot && !children[folder.id] && !listingErrors[folder.id] && (
          <Typography.Text role="status">Загрузка папок…</Typography.Text>
        )}
        {editor.saveError && <Alert type="error" message={editor.saveError} />}
        <DocumentPermissionsMatrix
          rows={rows}
          onChange={editor.change}
          disabled={editor.saving}
          scopePicker={
            !virtual && (
              <Select
                aria-label="Применить к"
                value={matching ? 'matching' : 'local'}
                disabled={editor.saving}
                onChange={(value) => setMatching(value === 'matching')}
                options={[
                  {
                    value: 'local',
                    label: ownerRoot
                      ? scope?.shipmentId != null
                        ? 'Только эта поставка'
                        : 'Только этот рейс'
                      : 'Только эта папка',
                  },
                  {
                    value: 'matching',
                    label: ownerRoot
                      ? scope?.shipmentId != null
                        ? 'Все поставки'
                        : 'Все рейсы'
                      : ownerLabel
                        ? 'Такие папки ' + ownerLabel
                        : 'Все однотипные папки',
                  },
                ]}
              />
            )
          }
        />
        {matching && (
          <Typography.Text type="secondary">
            Правило также действует на будущие папки с таким именем в этом месте структуры.
          </Typography.Text>
        )}
        {editor.dirty && <Typography.Text role="status">Изменения не сохранены</Typography.Text>}
      </Space>
    </Modal>
  );
}

export function DocumentOwnerFoldersAccessDialog({
  api,
  scope,
  title,
  onClose,
  onSaved,
}: {
  api: ProcessDocumentsApi;
  scope: DocumentRequestScope;
  title: string;
  onClose(): void;
  onSaved(): void | Promise<void>;
}) {
  return (
    <DocumentFolderAccessDialog
      ownerRoot
      api={api}
      scope={scope}
      folder={{ id: 'owner-root', title }}
      companyId={'companyId' in scope ? scope.companyId : undefined}
      onClose={onClose}
      onPatternSaved={onSaved}
    />
  );
}
