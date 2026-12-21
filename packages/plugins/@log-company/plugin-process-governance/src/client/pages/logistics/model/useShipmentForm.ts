/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { Form } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { useEffect, useMemo, useRef, useState } from 'react';
import { DEFAULT_LOGISTICS_STATUS } from '../../../../shared/logistics';
import { apiErrorMessage, isFormValidationError } from '../api/apiResponse';
import type { LogisticsService } from '../api/LogisticsService';
import type { LogisticsReferenceData, ReferenceRecord, ShipmentMutationInput, ShipmentRecord } from './types';

interface ShipmentFormValues {
  chineseClientIds: string[];
  companyId: string;
  status: string;
  invoiceNumber?: string;
  invoiceValue?: number;
  contractId?: string;
  customsScheme?: string;
  customsWarehouseId?: string;
  customsWarehouseStorageDate?: Dayjs | null;
  declarationNumber?: string;
  applicationNumber?: string;
  documentsInBadis?: boolean;
  customsPaymentsAmount?: number;
  ecoFee?: number;
  ktcAmount?: number;
  ntmCertificateGoods?: string;
  ntmSkkGoods?: string;
  ntmKfkGoods?: string;
  ntmHonestSignGoods?: string;
  ntmExportDeclarationRequired?: boolean;
  ntmHonestSignSum?: number;
  goodsCount?: number;
  enteredIn1c?: boolean;
  sentToClient?: boolean;
  additionalCheckResponseDeadline?: Dayjs | null;
  additionalCheckResponseDeadline60Days?: Dayjs | null;
  actualControl?: boolean;
  anosovDistributed?: boolean;
  managerComment?: string;
}

export interface ShipmentFormOptions {
  open: boolean;
  shipment: ShipmentRecord | null;
  referenceData: LogisticsReferenceData;
  service: LogisticsService;
  canSave: boolean;
  onClose: () => void;
  onSaved: (shipment: ShipmentRecord | null) => Promise<void>;
}

function dateValue(value: string | null): Dayjs | undefined {
  return value ? dayjs(value) : undefined;
}

function initialValues(shipment: ShipmentRecord | null): Partial<ShipmentFormValues> {
  return {
    chineseClientIds: shipment?.chineseClients.map((client) => client.id) ?? [],
    companyId: shipment?.company?.id,
    status: shipment?.status || DEFAULT_LOGISTICS_STATUS,
    invoiceNumber: shipment?.invoiceNumber,
    invoiceValue: shipment?.invoiceValue ?? undefined,
    contractId: shipment?.contract?.id,
    customsScheme: shipment?.customsScheme,
    customsWarehouseId: shipment?.customsWarehouse?.id,
    customsWarehouseStorageDate: dateValue(shipment?.customsWarehouseStorageDate ?? null),
    declarationNumber: shipment?.declarationNumber,
    applicationNumber: shipment?.applicationNumber,
    documentsInBadis: shipment?.documentsInBadis ?? false,
    customsPaymentsAmount: shipment?.customsPaymentsAmount ?? undefined,
    ecoFee: shipment?.ecoFee ?? undefined,
    ktcAmount: shipment?.ktcAmount ?? undefined,
    ntmCertificateGoods: shipment?.ntmCertificateGoods,
    ntmSkkGoods: shipment?.ntmSkkGoods,
    ntmKfkGoods: shipment?.ntmKfkGoods,
    ntmHonestSignGoods: shipment?.ntmHonestSignGoods,
    ntmExportDeclarationRequired: shipment?.ntmExportDeclarationRequired ?? false,
    ntmHonestSignSum: shipment?.ntmHonestSignSum ?? undefined,
    goodsCount: shipment?.goodsCount ?? undefined,
    enteredIn1c: shipment?.enteredIn1c ?? false,
    sentToClient: shipment?.sentToClient ?? false,
    additionalCheckResponseDeadline: dateValue(shipment?.additionalCheckResponseDeadline ?? null),
    additionalCheckResponseDeadline60Days: dateValue(shipment?.additionalCheckResponseDeadline60Days ?? null),
    actualControl: shipment?.actualControl ?? false,
    anosovDistributed: shipment?.anosovDistributed ?? false,
    managerComment: shipment?.managerComment,
  };
}

function shipmentInput(values: ShipmentFormValues, shipment: ShipmentRecord | null): ShipmentMutationInput {
  // validateFields omits unmounted tab fields. Only a registered, cleared date should reset a saved value.
  const dateString = (
    name: 'customsWarehouseStorageDate' | 'additionalCheckResponseDeadline' | 'additionalCheckResponseDeadline60Days',
  ) => (shipment && !(name in values) ? undefined : values[name]?.format('YYYY-MM-DD') ?? null);
  return {
    ...values,
    status: values.status !== (shipment?.status || DEFAULT_LOGISTICS_STATUS) ? values.status : undefined,
    customsScheme:
      shipment?.customsScheme && 'customsScheme' in values ? values.customsScheme ?? null : values.customsScheme,
    customsWarehouseStorageDate: dateString('customsWarehouseStorageDate'),
    additionalCheckResponseDeadline: dateString('additionalCheckResponseDeadline'),
    additionalCheckResponseDeadline60Days: dateString('additionalCheckResponseDeadline60Days'),
  };
}

function selectOption(item: ReferenceRecord) {
  return { value: item.id, label: item.label };
}

export function useShipmentForm({
  open,
  shipment,
  referenceData,
  service,
  canSave,
  onClose,
  onSaved,
}: ShipmentFormOptions) {
  const [form] = Form.useForm<ShipmentFormValues>();
  const pendingSave = useRef<symbol | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [historyRevision, setHistoryRevision] = useState(0);
  const selectedCompanyId = Form.useWatch('companyId', form);

  useEffect(() => {
    if (!open) {
      return;
    }
    setSaving(false);
    setError(null);
    form.setFieldsValue(initialValues(shipment));
    return () => {
      pendingSave.current = null;
    };
  }, [form, open, shipment]);

  const options = useMemo(
    () => ({
      clients: referenceData.chineseClients.map(selectOption),
      companies: referenceData.companies.map(selectOption),
      contracts: referenceData.contracts
        .filter((item) => selectedCompanyId && item.companyIds.includes(selectedCompanyId))
        .map(selectOption),
      warehouses: referenceData.customsWarehouses.map(selectOption),
    }),
    [referenceData, selectedCompanyId],
  );

  const selectCompany = (companyId: string): void => {
    const contractId = form.getFieldValue('contractId');
    if (
      contractId &&
      !referenceData.contracts.some((contract) => contract.id === contractId && contract.companyIds.includes(companyId))
    ) {
      form.setFieldValue('contractId', undefined);
    }
  };

  const cancel = (): void => {
    if (!pendingSave.current) onClose();
  };

  const save = async (): Promise<void> => {
    if (!open || !canSave || pendingSave.current) return;
    const request = Symbol();
    pendingSave.current = request;
    setSaving(true);
    try {
      const values = await form.validateFields();
      if (pendingSave.current !== request) return;
      setError(null);
      const input = shipmentInput(values, shipment);
      let created: ShipmentRecord | null = null;
      if (shipment) {
        await service.updateShipment(shipment.id, input);
      } else {
        created = await service.createShipment(input);
      }
      if (pendingSave.current !== request) return;
      if (shipment) setHistoryRevision((current) => current + 1);
      await onSaved(created);
    } catch (reason) {
      if (pendingSave.current !== request || isFormValidationError(reason)) return;
      setError(apiErrorMessage(reason, 'Не удалось сохранить поставку'));
    } finally {
      if (pendingSave.current === request) {
        pendingSave.current = null;
        setSaving(false);
      }
    }
  };

  return { form, selectedCompanyId, options, selectCompany, save, cancel, saving, error, historyRevision };
}
