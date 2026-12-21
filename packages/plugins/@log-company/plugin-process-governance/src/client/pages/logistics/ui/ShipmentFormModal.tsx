/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { Checkbox, Col, DatePicker, Form, Input, InputNumber, Modal, Row, Select, Tabs } from 'antd';
import { DecimalInput } from '../../../shared/ui';
import React from 'react';
import {
  LOGISTICS_STATUS_LABELS,
  LOGISTICS_STATUS_VALUES,
  SHIPMENT_CUSTOMS_FIELD_LABELS,
} from '../../../../shared/logistics';
import { useShipmentForm, type ShipmentFormOptions } from '../model/useShipmentForm';
import { HistoryTable } from './HistoryTable';

const FIELD_LABELS = {
  customsPaymentsAmount: 'Сумма таможенных платежей',
  ecoFee: 'Экологический сбор',
  ktcAmount: SHIPMENT_CUSTOMS_FIELD_LABELS.ktc_amount,
  ntmHonestSignSum: 'Сумма «Честного знака»',
  additionalCheckResponseDeadline: SHIPMENT_CUSTOMS_FIELD_LABELS.additional_check_response_deadline,
  additionalCheckResponseDeadline60Days: SHIPMENT_CUSTOMS_FIELD_LABELS.additional_check_response_deadline_60_days,
  documentsInBadis: 'Документы в БАДИС',
  enteredIn1c: 'Внесено в 1С',
  sentToClient: 'Отправлено клиенту',
  actualControl: 'Фактический контроль',
  anosovDistributed: 'Распределено Аносовым',
  ntmCertificateGoods: 'Товары для сертификата',
  ntmSkkGoods: 'Товары для СКК',
  ntmKfkGoods: 'Товары для КФК',
  ntmHonestSignGoods: 'Товары для «Честного знака»',
} as const;

export function ShipmentFormModal(props: ShipmentFormOptions) {
  const { open, shipment, service, canSave } = props;
  const { form, selectedCompanyId, options, selectCompany, save, cancel, saving, error, historyRevision } =
    useShipmentForm(props);
  const disabled = !canSave || saving;

  const generalFields = (
    <Row gutter={16}>
      <Col xs={24} md={12}>
        <Form.Item
          name="chineseClientIds"
          label="Китайские клиенты"
          rules={[{ required: true, type: 'array', min: 1, message: 'Выберите хотя бы одного китайского клиента' }]}
        >
          <Select mode="multiple" showSearch optionFilterProp="label" options={options.clients} />
        </Form.Item>
      </Col>
      <Col xs={24} md={12}>
        <Form.Item
          name="companyId"
          label="Наша компания"
          rules={[{ required: true, message: 'Выберите нашу компанию' }]}
        >
          <Select showSearch optionFilterProp="label" options={options.companies} onChange={selectCompany} />
        </Form.Item>
      </Col>
      <Col xs={24} md={12}>
        <Form.Item name="status" label="Статус">
          <Select
            options={LOGISTICS_STATUS_VALUES.map((value) => ({
              value,
              label: LOGISTICS_STATUS_LABELS[value],
            }))}
          />
        </Form.Item>
      </Col>
      <Col xs={24} md={12}>
        <Form.Item name="contractId" label="Контракт">
          <Select
            allowClear
            showSearch
            disabled={disabled || !selectedCompanyId}
            optionFilterProp="label"
            options={options.contracts}
            notFoundContent={selectedCompanyId ? 'У компании нет доступных контрактов' : 'Сначала выберите компанию'}
          />
        </Form.Item>
      </Col>
      <Col xs={24} md={12}>
        <Form.Item name="invoiceNumber" label="Номер инвойса">
          <Input />
        </Form.Item>
      </Col>
      <Col xs={24} md={12}>
        <Form.Item name="invoiceValue" label="Стоимость по инвойсу">
          <DecimalInput stringMode={false} precision={2} style={{ width: '100%' }} />
        </Form.Item>
      </Col>
      <Col xs={24} md={12}>
        <Form.Item name="customsScheme" label="Таможенная схема">
          <Select
            allowClear
            options={[
              { value: 'operator', label: 'Оператор' },
              { value: 'els', label: 'ЕЛС' },
            ]}
          />
        </Form.Item>
      </Col>
      <Col xs={24} md={12}>
        <Form.Item name="goodsCount" label="Количество товаров">
          <InputNumber decimalSeparator="," min={0} style={{ width: '100%' }} />
        </Form.Item>
      </Col>
      <Col span={24}>
        <Form.Item name="managerComment" label="Комментарий менеджера">
          <Input.TextArea rows={3} />
        </Form.Item>
      </Col>
    </Row>
  );

  const customsFields = (
    <Row gutter={16}>
      <Col xs={24} md={12}>
        <Form.Item name="customsWarehouseId" label="СВХ">
          <Select allowClear showSearch optionFilterProp="label" options={options.warehouses} />
        </Form.Item>
      </Col>
      <Col xs={24} md={12}>
        <Form.Item name="customsWarehouseStorageDate" label="Дата размещения на СВХ">
          <DatePicker format="DD.MM.YYYY" style={{ width: '100%' }} />
        </Form.Item>
      </Col>
      <Col xs={24} md={12}>
        <Form.Item name="declarationNumber" label="Номер декларации">
          <Input />
        </Form.Item>
      </Col>
      <Col xs={24} md={12}>
        <Form.Item name="applicationNumber" label="Номер заявления">
          <Input />
        </Form.Item>
      </Col>
      {(['customsPaymentsAmount', 'ecoFee', 'ktcAmount', 'ntmHonestSignSum'] as const).map((name) => (
        <Col xs={24} md={12} key={name}>
          <Form.Item name={name} label={FIELD_LABELS[name]}>
            <DecimalInput stringMode={false} precision={2} style={{ width: '100%' }} />
          </Form.Item>
        </Col>
      ))}
      {(['additionalCheckResponseDeadline', 'additionalCheckResponseDeadline60Days'] as const).map((name) => (
        <Col xs={24} md={12} key={name}>
          <Form.Item name={name} label={FIELD_LABELS[name]}>
            <DatePicker format="DD.MM.YYYY" style={{ width: '100%' }} />
          </Form.Item>
        </Col>
      ))}
      {(['documentsInBadis', 'enteredIn1c', 'sentToClient', 'actualControl', 'anosovDistributed'] as const).map(
        (name) => (
          <Col xs={24} md={12} key={name}>
            <Form.Item name={name} valuePropName="checked">
              <Checkbox>{FIELD_LABELS[name]}</Checkbox>
            </Form.Item>
          </Col>
        ),
      )}
    </Row>
  );

  const ntmFields = (
    <Row gutter={16}>
      {(['ntmCertificateGoods', 'ntmSkkGoods', 'ntmKfkGoods', 'ntmHonestSignGoods'] as const).map((name) => (
        <Col xs={24} md={12} key={name}>
          <Form.Item name={name} label={FIELD_LABELS[name]}>
            <Input.TextArea rows={3} />
          </Form.Item>
        </Col>
      ))}
      <Col span={24}>
        <Form.Item name="ntmExportDeclarationRequired" valuePropName="checked">
          <Checkbox>Требуется экспортная декларация</Checkbox>
        </Form.Item>
      </Col>
    </Row>
  );

  return (
    <Modal
      open={open}
      width={920}
      title={shipment ? `Поставка №${shipment.shipmentNumber}` : 'Новая поставка'}
      okText="Сохранить"
      cancelText="Отмена"
      confirmLoading={saving}
      okButtonProps={{ disabled }}
      cancelButtonProps={{ disabled: saving }}
      closable={!saving}
      maskClosable={!saving}
      keyboard={!saving}
      onOk={save}
      onCancel={cancel}
      destroyOnClose
    >
      {error ? <div className="lc-logistics-error">{error}</div> : null}
      <Form form={form} layout="vertical" disabled={disabled}>
        <Tabs
          items={[
            { key: 'general', label: 'Основное', children: generalFields },
            { key: 'customs', label: 'Оформление', children: customsFields },
            { key: 'ntm', label: 'НТМ', children: ntmFields },
            ...(shipment
              ? [
                  {
                    key: 'history',
                    label: 'История',
                    children: (
                      <HistoryTable
                        entityKind="shipment"
                        entityId={shipment.id}
                        service={service}
                        revision={historyRevision}
                      />
                    ),
                  },
                ]
              : []),
          ]}
        />
      </Form>
    </Modal>
  );
}
