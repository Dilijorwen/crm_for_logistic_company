/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { Alert, Form, Input, Modal, Select, Tabs } from 'antd';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useEmployeeOptions } from '../../../shared/lib';
import { apiErrorMessage, isFormValidationError } from '../api/apiResponse';
import { HistoryTable } from './HistoryTable';
import type { LogisticsService } from '../api/LogisticsService';
import { RunShipmentsPanel } from './RunShipmentsPanel';
import type { LogisticsReferenceData, ReferenceRecord, RunMutationInput, TransportRunRecord } from '../model/types';
import type { LogisticsPermissions } from '../model/useLogisticsPermissions';
import { TRANSPORT_TYPES, TRANSPORT_TYPE_LABELS } from '../../../../shared/transport';

interface RunFormValues {
  transportType: string;
  registrationNumber: string;
  departureCityId?: string;
  managerId?: string;
  declarantId?: string;
  managerIds?: string[];
  declarantIds?: string[];
  parentRunIds?: string[];
}

interface RunModalProps {
  open: boolean;
  run: TransportRunRecord | null;
  runs: TransportRunRecord[];
  initialTab?: 'run' | 'shipments' | 'history';
  referenceData: LogisticsReferenceData;
  service: LogisticsService;
  permissions: LogisticsPermissions;
  onClose: () => void;
  onChanged: () => Promise<void>;
}

export function RunModal({
  open,
  run,
  runs,
  initialTab = 'run',
  referenceData,
  service,
  permissions,
  onClose,
  onChanged,
}: RunModalProps) {
  const [form] = Form.useForm<RunFormValues>();
  const [savedRun, setSavedRun] = useState<TransportRunRecord | null>(run);
  const [activeTab, setActiveTab] = useState('run');
  const pendingSave = useRef<symbol | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [historyRevision, setHistoryRevision] = useState(0);

  useEffect(() => {
    if (!open) {
      return;
    }
    setSaving(false);
    setSavedRun(run);
    setActiveTab(run && initialTab !== 'run' ? initialTab : 'run');
    setError(null);
    form.setFieldsValue({
      registrationNumber: run?.registrationNumber,
      transportType: run?.transportType,
      departureCityId: run?.departureCity?.id,
      managerId: run?.manager?.id,
      declarantId: run?.declarant?.id,
      managerIds: run?.managers.map((item) => item.id) || [],
      declarantIds: run?.declarants.map((item) => item.id) || [],
      parentRunIds: run?.parentRuns.map((item) => item.id) || [],
    });
    return () => {
      pendingSave.current = null;
    };
  }, [form, initialTab, open, run]);

  // Keep the labels of previous assignments even after a role is revoked.
  const assigned = [run?.manager, run?.declarant, ...(run?.managers ?? []), ...(run?.declarants ?? [])].filter(
    (item): item is ReferenceRecord => !!item,
  );
  const employees = new Map([...assigned, ...referenceData.users].map((item) => [item.id, item]));
  const canSave = savedRun ? permissions.canUpdateRun(savedRun.id) : permissions.canCreateRun;
  const save = async (): Promise<void> => {
    if (!open || !canSave || pendingSave.current) return;
    const request = Symbol();
    pendingSave.current = request;
    setSaving(true);
    let persisted = false;
    try {
      const values = await form.validateFields();
      if (pendingSave.current !== request) return;
      const input: RunMutationInput = {
        registrationNumber: values.registrationNumber,
        transportType: values.transportType,
        departureCityId: values.departureCityId || null,
        managerId: values.managerId || null,
        declarantId: values.declarantId || null,
        managerIds: values.managerIds || [],
        declarantIds: values.declarantIds || [],
        parentRunIds: values.parentRunIds || [],
      };
      setError(null);
      if (savedRun) {
        await service.updateRun(savedRun.id, input);
        if (pendingSave.current !== request) return;
        setSavedRun({
          ...savedRun,
          registrationNumber: input.registrationNumber,
          departureCity: referenceData.departureCities.find((item) => item.id === input.departureCityId) || null,
          manager: employees.get(input.managerId ?? '') || null,
          declarant: employees.get(input.declarantId ?? '') || null,
          managers: [...employees.values()].filter((item) => input.managerIds.includes(item.id)),
          declarants: [...employees.values()].filter((item) => input.declarantIds.includes(item.id)),
          parentRuns: runs
            .filter((item) => input.parentRunIds.includes(item.id))
            .map((item) => ({ id: item.id, label: String(item.runNumber) })),
        });
        setHistoryRevision((current) => current + 1);
      } else {
        const created = await service.createRun(input);
        if (pendingSave.current !== request) return;
        setSavedRun({ ...created, registrationNumber: input.registrationNumber });
        setActiveTab('shipments');
      }
      persisted = true;
      await onChanged();
    } catch (reason) {
      if (pendingSave.current !== request) return;
      if (persisted) {
        const detail = apiErrorMessage(reason, '');
        setError(`ТС сохранено, но не удалось обновить рабочий список.${detail ? ' ' + detail : ''}`);
      } else if (isFormValidationError(reason)) {
        setActiveTab('run');
      } else {
        setError(apiErrorMessage(reason, 'Не удалось сохранить ТС'));
      }
    } finally {
      if (pendingSave.current === request) {
        pendingSave.current = null;
        setSaving(false);
      }
    }
  };

  const userOptions = referenceData.users.map((item) => ({ value: item.id, label: item.label }));
  const declarantOptions = referenceData.declarants.map((item) => ({ value: item.id, label: item.label }));
  const employeeSelect = {
    allowClear: true,
    showSearch: true,
    optionFilterProp: 'label',
    labelRender: ({ value, label }: { value: string | number; label: React.ReactNode }) =>
      label ?? employees.get(String(value))?.label ?? value,
  };
  const managers = useEmployeeOptions(form, 'managerId', userOptions);
  const manager = useEmployeeOptions(form, 'managerIds', userOptions);
  const declarants = useEmployeeOptions(form, 'declarantId', declarantOptions);
  const declarant = useEmployeeOptions(form, 'declarantIds', declarantOptions);
  const runOptions = useMemo(
    () =>
      runs
        .filter((item) => item.id !== savedRun?.id)
        .map((item) => ({ value: item.id, label: `№${item.runNumber} — ${item.registrationNumber}` })),
    [runs, savedRun?.id],
  );

  return (
    <Modal
      open={open}
      width={1050}
      title={savedRun ? `ТС №${savedRun.runNumber}` : 'Новое транспортное средство'}
      okText={savedRun ? 'Сохранить' : 'Создать и перейти к поставкам'}
      cancelText="Закрыть"
      confirmLoading={saving}
      okButtonProps={{ disabled: !canSave || saving }}
      cancelButtonProps={{ disabled: saving }}
      closable={!saving}
      maskClosable={!saving}
      keyboard={!saving}
      onOk={save}
      onCancel={() => {
        if (!pendingSave.current) onClose();
      }}
      destroyOnClose
    >
      {error ? <Alert type="error" showIcon message={error} className="lc-logistics-panel-alert" /> : null}
      <Tabs
        activeKey={activeTab}
        onChange={setActiveTab}
        items={[
          {
            key: 'run',
            label: 'Транспортное средство',
            forceRender: true,
            children: (
              <Form form={form} layout="vertical" disabled={!canSave || saving} className="lc-logistics-run-form">
                <Form.Item
                  name="transportType"
                  label="Тип перевозки"
                  rules={[{ required: true, message: 'Выберите тип перевозки' }]}
                >
                  <Select options={TRANSPORT_TYPES.map((value) => ({ value, label: TRANSPORT_TYPE_LABELS[value] }))} />
                </Form.Item>
                <Form.Item
                  name="registrationNumber"
                  label="Номер ТС"
                  extra="Допустимы латинские буквы, цифры и спецсимволы. Удаляются только пробелы, похожие русские буквы — приводятся к латинским."
                  rules={[{ required: true, message: 'Укажите номер ТС' }]}
                >
                  <Input autoComplete="off" maxLength={32} />
                </Form.Item>
                <Form.Item name="departureCityId" label="Город отправления">
                  <Select
                    allowClear
                    showSearch
                    optionFilterProp="label"
                    options={referenceData.departureCities.map((item) => ({ value: item.id, label: item.label }))}
                  />
                </Form.Item>
                <Form.Item name="managerId" label="Менеджер">
                  <Select {...employeeSelect} options={manager} />
                </Form.Item>
                <Form.Item name="managerIds" label="Дополнительный менеджер">
                  <Select {...employeeSelect} mode="multiple" options={managers} />
                </Form.Item>
                <Form.Item name="declarantId" label="Декларант">
                  <Select {...employeeSelect} options={declarant} />
                </Form.Item>
                <Form.Item name="declarantIds" label="Дополнительный декларант">
                  <Select {...employeeSelect} mode="multiple" options={declarants} />
                </Form.Item>
                <Form.Item name="parentRunIds" label="Исходное ТС для реэкспорта">
                  <Select mode="multiple" allowClear showSearch optionFilterProp="label" options={runOptions} />
                </Form.Item>
              </Form>
            ),
          },
          {
            key: 'shipments',
            label: 'Поставки',
            disabled: !savedRun,
            children: savedRun ? (
              <RunShipmentsPanel
                runId={savedRun.id}
                referenceData={referenceData}
                service={service}
                canManageLinks={permissions.canUpdateRun(savedRun.id)}
                canCreateShipment={permissions.canCreateShipment}
                canUpdateShipment={permissions.canUpdateShipment}
                onChanged={onChanged}
              />
            ) : null,
          },
          {
            key: 'history',
            label: 'История',
            disabled: !savedRun,
            children: savedRun ? (
              <HistoryTable entityKind="run" entityId={savedRun.id} service={service} revision={historyRevision} />
            ) : null,
          },
        ]}
      />
    </Modal>
  );
}
