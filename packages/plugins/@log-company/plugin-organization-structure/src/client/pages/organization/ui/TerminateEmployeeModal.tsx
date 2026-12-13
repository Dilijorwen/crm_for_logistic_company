/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { Alert, Button, Flex, Modal, Select, Spin } from 'antd';
import React, { useEffect, useState } from 'react';
import { useOrganizationTranslation } from '../../../shared/lib';
import { apiErrorMessage } from '../api/apiResponse';
import type { OrganizationStructureService } from '../api/organizationStructureService';
import type { ChatOwnershipOptions, ChatOwnershipTransfer, OrganizationEmployee } from '../model/types';

interface TerminateEmployeeModalProps {
  employee: Pick<OrganizationEmployee, 'id' | 'nickname'>;
  service: Pick<OrganizationStructureService, 'getChatOwnershipTransfers'>;
  onClose: () => void;
  onSubmit: (transfers: ChatOwnershipTransfer[]) => Promise<void>;
}

export function TerminateEmployeeModal({ employee, service, onClose, onSubmit }: TerminateEmployeeModalProps) {
  const { t } = useOrganizationTranslation();
  const [groups, setGroups] = useState<ChatOwnershipOptions[]>();
  const [choices, setChoices] = useState<Record<string, string>>({});
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    setError('');
    setGroups(undefined);
    setChoices({});
    service
      .getChatOwnershipTransfers(employee.id)
      .then((result) => {
        if (active) setGroups(result);
      })
      .catch((failure) => {
        if (active) setError(apiErrorMessage(failure, 'Не удалось проверить группы сотрудника.'));
      });
    return () => {
      active = false;
    };
  }, [service, employee.id, attempt]);

  const ready = groups && !error && groups.every(({ chatId }) => choices[chatId]);
  const submit = async () => {
    if (!groups || !ready || saving) return;
    setSaving(true);
    try {
      await onSubmit(groups.map(({ chatId }) => ({ chatId, memberId: choices[chatId] })));
    } catch (failure) {
      setError(apiErrorMessage(failure, 'Не удалось уволить сотрудника. Обновите список групп и повторите попытку.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      title={t('employees.terminate')}
      okText={t('employees.terminate')}
      cancelText={t('common.cancel')}
      okButtonProps={{ danger: true, disabled: !ready }}
      confirmLoading={saving}
      onOk={submit}
      onCancel={saving ? undefined : onClose}
    >
      <Flex vertical gap="middle">
        {t('employees.terminateConfirm', { name: employee.nickname })}
        {!groups && !error && <Spin aria-label="Проверка групп" />}
        {error && (
          <Alert
            message={error}
            type="error"
            action={<Button onClick={() => setAttempt(attempt + 1)}>Обновить</Button>}
          />
        )}
        {groups?.length ? 'Выберите нового владельца для каждой группы.' : null}
        {groups?.map(({ chatId, title, candidates }) => (
          <Flex vertical key={chatId} gap="small">
            <span>{title}</span>
            {candidates.length ? (
              <Select
                aria-label={`Новый владелец группы «${title}»`}
                placeholder="Выберите участника"
                disabled={saving}
                value={choices[chatId]}
                options={candidates.map(({ memberId, name }) => ({ value: memberId, label: name }))}
                onChange={(memberId: string) => setChoices((current) => ({ ...current, [chatId]: memberId }))}
              />
            ) : (
              <Alert
                type="warning"
                message="Сначала добавьте в группу ещё одного участника, затем повторите увольнение."
              />
            )}
          </Flex>
        ))}
      </Flex>
    </Modal>
  );
}
