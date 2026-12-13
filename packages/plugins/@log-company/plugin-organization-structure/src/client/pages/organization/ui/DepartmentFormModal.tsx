/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { Alert, Form, Input, Modal, TreeSelect } from 'antd';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useOrganizationTranslation } from '../../../shared/lib';
import {
  DepartmentManagerAssignmentError,
  type OrganizationStructureService,
} from '../api/organizationStructureService';
import { buildDepartmentTree } from '../lib/departmentTree';
import type { DepartmentMutationInput, DepartmentTreeNode, Identifier, OrganizationDepartment } from '../model/types';
import { RemoteEmployeeSelect } from './RemoteEmployeeSelect';

interface DepartmentFormValues {
  title: string;
  parentId?: Identifier;
  managerId?: Identifier;
}

interface DepartmentFormModalProps {
  open: boolean;
  loading: boolean;
  service: OrganizationStructureService;
  departments: OrganizationDepartment[];
  department?: OrganizationDepartment;
  initialParentId?: Identifier | null;
  canAssignManager: boolean;
  onClose: () => void;
  onSubmit: (input: DepartmentMutationInput) => Promise<void>;
}

function toTreeSelectData(
  nodes: DepartmentTreeNode[],
): Array<{ value: Identifier; title: string; children: ReturnType<typeof toTreeSelectData> }> {
  return nodes.map((node) => ({ value: node.id, title: node.title, children: toTreeSelectData(node.children) }));
}

export function DepartmentFormModal(props: DepartmentFormModalProps) {
  const { t } = useOrganizationTranslation();
  const [form] = Form.useForm<DepartmentFormValues>();
  const treeData = useMemo(() => toTreeSelectData(buildDepartmentTree(props.departments)), [props.departments]);
  const currentManager = props.department?.owners[0];
  const [assignmentError, setAssignmentError] = useState<DepartmentManagerAssignmentError>();
  const submitting = useRef(false);

  useEffect(() => {
    if (props.open) {
      form.setFieldsValue({
        title: props.department?.title || '',
        parentId: props.department?.parentId || props.initialParentId || undefined,
        managerId: currentManager?.id,
      });
    } else {
      setAssignmentError(undefined);
      form.resetFields();
    }
  }, [currentManager?.id, form, props.department, props.initialParentId, props.open]);

  const submit = async (values: DepartmentFormValues): Promise<void> => {
    if (submitting.current || props.loading) return;
    submitting.current = true;
    try {
      const managerId = values.managerId ?? null;
      await props.onSubmit({
        title: values.title,
        parentId: values.parentId || null,
        ...(props.canAssignManager && managerId !== (currentManager?.id ?? null) ? { managerId } : {}),
        ...(assignmentError ? { createdDepartmentId: assignmentError.departmentId } : {}),
      });
    } catch (error) {
      if (!(error instanceof DepartmentManagerAssignmentError)) throw error;
      setAssignmentError(error);
    } finally {
      submitting.current = false;
    }
  };

  return (
    <Modal
      open={props.open}
      title={
        props.department
          ? t('departments.edit')
          : props.initialParentId
            ? t('departments.createChild')
            : t('departments.createRoot')
      }
      okText={props.department || assignmentError ? t('common.save') : t('common.create')}
      cancelText={t('common.cancel')}
      confirmLoading={props.loading}
      onCancel={() => {
        if (!submitting.current && !props.loading) props.onClose();
      }}
      onOk={() => form.submit()}
      destroyOnClose
    >
      <Form form={form} layout="vertical" disabled={props.loading} onFinish={submit}>
        {assignmentError && <Alert type="warning" message={assignmentError.message} />}
        <Form.Item
          name="title"
          label={t('departments.name')}
          rules={[{ required: true, whitespace: true, message: t('validation.nameRequired') }]}
        >
          <Input
            maxLength={255}
            disabled={props.loading || Boolean(assignmentError)}
            autoFocus
            aria-label={t('departments.name')}
          />
        </Form.Item>
        {!props.department ? (
          <Form.Item name="parentId" label={t('departments.parent')}>
            <TreeSelect
              allowClear
              disabled
              treeDefaultExpandAll
              treeData={treeData}
              placeholder={t('departments.root')}
              aria-label={t('departments.parent')}
            />
          </Form.Item>
        ) : null}
        {props.canAssignManager ? (
          <Form.Item name="managerId" label={t('departments.manager')}>
            <RemoteEmployeeSelect
              open={props.open}
              service={props.service}
              currentEmployees={currentManager ? [currentManager] : []}
            />
          </Form.Item>
        ) : null}
      </Form>
    </Modal>
  );
}
