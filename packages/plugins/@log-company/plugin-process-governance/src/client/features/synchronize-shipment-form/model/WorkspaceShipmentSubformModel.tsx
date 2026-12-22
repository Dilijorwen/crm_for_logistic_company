/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { SubFormListFieldModel } from '@nocobase/client';
import { DisconnectOutlined, DownOutlined, PlusOutlined, FileTextOutlined, InboxOutlined } from '@ant-design/icons';
import { Button, Collapse, Dropdown, Form, Space, Tabs, Typography, theme, type FormInstance } from 'antd';
import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { WORKSPACE_DETACHED_SHIPMENT_IDS_FIELD, WORKSPACE_SHIPMENT_DOCUMENTS } from '../../../../shared/workspace';
import { DEFAULT_LOGISTICS_STATUS, SHIPMENT_REFERENCE_FIELDS } from '../../../../shared/logistics';
import { LogisticsWorkspaceShipmentFieldsGridModel } from './WorkspaceShipmentFieldsGridModel';
import { rememberSelectedShipments, setShipmentSelectionPending } from './unifiedShipmentSave';
import {
  ScopedNativeBlock,
  SharedShipmentLinks,
  VehicleDocuments,
  useProcessCardNumbers,
  useShipmentNavigation,
  useWorkspaceCargo,
} from '../../../shared/ui';

interface ShipmentRow extends Record<string, unknown> {
  id?: string | number;
  workspaceDraftKey?: string;
  invoice_number?: string;
  __is_stored__?: boolean;
}

const ActiveShipment = React.createContext<ShipmentRow | undefined>(undefined);

function cardLabel(row: ShipmentRow, index: number, cardNumber?: string | number) {
  let number = 'Новая карточка ДТ ' + (index + 1);
  if (row?.id != null) {
    number = row.__is_stored__ ? 'Новая привязка' : 'Карточка ДТ';
    if (cardNumber != null) number = 'Карточка №' + cardNumber;
  }
  const clients = Array.isArray(row?.chinese_client) ? row.chinese_client : [row?.chinese_client];
  const names = clients.map((client) => (typeof client?.name === 'string' ? client.name : '')).filter(Boolean);
  if (row?.id != null && cardNumber == null && row.invoice_number) names.push(row.invoice_number);
  return [number, ...names].join(' · ');
}

function WorkspaceShipmentSubform({
  model,
  nativeFields,
}: {
  model: LogisticsWorkspaceShipmentSubformModel;
  nativeFields: React.ReactElement;
}) {
  const graph = useShipmentNavigation()?.graph;
  const cargo = useWorkspaceCargo();
  const cardNumbers = useProcessCardNumbers();
  const numberOf = (row: ShipmentRow) => cardNumbers?.[String(row?.id)];
  const form = model.context.form;
  const name = model.props.name;
  const shipmentPath = Array.isArray(name) ? name : [name];
  const parents: unknown = Form.useWatch('parent_runs', { form, preserve: true });
  const watched: unknown = Form.useWatch(name, { form, preserve: true });
  const [activeKey, setActiveKey] = useState<string | undefined>(
    () => model.context.view?.inputArgs?.workspaceSelectedCardId ?? undefined,
  );
  const nextDraft = useRef(0);
  const draftBindings = useRef(
    new Map<string, { form: FormInstance; companyPath(): (string | number)[]; setTokens(tokens: string[]): void }>(),
  );
  const fieldsRef = useRef<HTMLDivElement>(null);
  const { token } = theme.useToken();
  const value: unknown = watched ?? form.getFieldValue(name);
  const rows = useMemo<ShipmentRow[]>(() => (Array.isArray(value) ? value : []), [value]);
  const items = useMemo(
    () =>
      rows.map((row, index) => ({
        key: row?.id == null ? row.workspaceDraftKey ?? `new-${index}` : String(row.id),
        label: cardLabel(row, index, cardNumbers?.[String(row?.id)]),
      })),
    [rows, cardNumbers],
  );
  const selected = items.findIndex((item) => item.key === activeKey);
  const index = selected === -1 ? 0 : selected;
  const shipmentId = rows[index]?.id;
  useLayoutEffect(() => {
    const body = fieldsRef.current?.querySelector(':scope > .ant-card > .ant-card-body');
    if (!body) return;
    // Keep NocoBase's row wrappers and their validation registered while switching tabs.
    Array.from(body.children)
      .slice(0, rows.length)
      .forEach((row, rowIndex) => {
        row.toggleAttribute('hidden', rowIndex !== index);
      });
  }, [index, rows.length, nativeFields]);
  if (model.context.flowSettingsEnabled) return nativeFields;
  const canCreate = Boolean(model.props.allowCreate && model.props.allowAddNew);
  const canAssociate = Boolean(model.props.allowSelectExistingRecord);
  function addShipment() {
    const workspaceDraftKey = `draft-${++nextDraft.current}`;
    setActiveKey(workspaceDraftKey);
    model.props.onChange([...rows, { __is_new__: true, status: DEFAULT_LOGISTICS_STATUS, workspaceDraftKey }]);
  }
  async function detachShipment() {
    if (shipmentId != null) {
      const number = numberOf(rows[index]);
      const confirmed = await model.context.modal.confirm({
        title: number == null ? 'Отвязать карточку ДТ от ТС?' : `Отвязать карточку №${number} от ТС?`,
        content: 'Связь будет снята после сохранения ТС.',
        okText: 'Отвязать',
        cancelText: 'Отмена',
        autoFocusButton: 'cancel',
      });
      if (!confirmed) return;
    }
    if (shipmentId != null && !rows[index].__is_stored__ && model.context.view?.inputArgs?.filterByTk) {
      const previous: string[] = form.getFieldValue(WORKSPACE_DETACHED_SHIPMENT_IDS_FIELD) ?? [];
      form.setFieldValue(WORKSPACE_DETACHED_SHIPMENT_IDS_FIELD, [...new Set([...previous, String(shipmentId)])]);
    }
    const remaining = rows.filter((_, rowIndex) => rowIndex !== index);
    const nextIndex = Math.min(index, remaining.length - 1);
    const next = remaining[nextIndex];
    const removedDraft = rows[index].workspaceDraftKey;
    if (removedDraft) draftBindings.current.delete(removedDraft);
    setActiveKey(next && (next.id == null ? next.workspaceDraftKey ?? `new-${nextIndex}` : String(next.id)));
    model.props.onChange(remaining);
  }
  const number = rows[index] && numberOf(rows[index]);
  const detachLabel = shipmentId == null ? 'Убрать черновик' : 'Отвязать';
  return (
    <div className={graph ? 'lc-process-column' : undefined}>
      <section className={graph ? 'lc-dt-pane' : undefined}>
        <div className={graph ? 'lc-process-cap' : undefined}>
          {graph && (
            <h3 className="lc-process-title">
              <FileTextOutlined />
              {number != null ? 'Карточка №' + number : items[index]?.label ?? 'Карточки ДТ'}
            </h3>
          )}
          <SharedShipmentLinks
            shipmentId={shipmentId}
            currentKey={items[index]?.key}
            items={items}
            rows={Array.isArray(value) ? rows : undefined}
            select={setActiveKey}
            form={form}
            emitter={model.context.blockModel.emitter}
          />
          <Space wrap>
            {(canCreate || canAssociate) && (
              <Dropdown
                trigger={['click']}
                disabled={model.props.disabled || cargo?.saving || model.props.workspaceSelectionPending}
                menu={{
                  items: [
                    { key: 'create', label: 'Создать новую карточку ДТ', disabled: !canCreate },
                    { key: 'associate', label: 'Привязать существующую', disabled: !canAssociate },
                  ],
                  onClick: ({ key }) => (key === 'create' ? addShipment() : model.props.onSelectExitRecordClick()),
                }}
              >
                <Button
                  type={graph ? 'primary' : 'default'}
                  ghost={graph}
                  aria-label="Добавить карточку ДТ"
                  icon={<PlusOutlined />}
                  disabled={model.props.disabled}
                >
                  {graph && rows.length ? 'Карточка ДТ' : 'Добавить карточку ДТ'} <DownOutlined />
                </Button>
              </Dropdown>
            )}
            {rows.length > 0 && (
              <Button
                icon={<DisconnectOutlined />}
                disabled={model.props.disabled || cargo?.saving}
                aria-label={detachLabel}
                title={shipmentId != null ? 'Карточка ДТ будет отвязана при сохранении ТС' : detachLabel}
                onClick={detachShipment}
              >
                {!graph && detachLabel}
              </Button>
            )}
          </Space>
        </div>
        {Array.isArray(parents) && parents.length > 0 && (
          <Typography.Text type="secondary">
            Реэкспорт всего ТС. Создайте новые карточки ДТ со своими документами.
          </Typography.Text>
        )}
        {!graph && rows.length > 0 && <Tabs items={items} activeKey={items[index].key} onChange={setActiveKey} />}

        {rows.length ? (
          <div ref={fieldsRef} className="lc-dt-fields">
            <ActiveShipment.Provider value={graph ? rows[index] : undefined}>
              {React.cloneElement(nativeFields, {
                allowAddNew: false,
                allowSelectExistingRecord: false,
                allowDisassociation: false,
                // The stock list reads this prop only for its per-row remove icon.
                // Form.List still gets the original rows from the form store.
                value: undefined,
              })}
            </ActiveShipment.Provider>
          </div>
        ) : (
          <Typography.Text type="secondary">Карточек ДТ пока нет</Typography.Text>
        )}
      </section>
      {graph && rows.length > 0 && shipmentId == null && cargo?.canCreate && (
        <section className="lc-dt-pane">
          <div className="lc-process-cap">
            <h3 className="lc-process-title">
              <InboxOutlined />
              Заказы карго
            </h3>
          </div>
          <Typography.Text type="secondary">Сохраните карточку ДТ, чтобы создать заказ карго.</Typography.Text>
        </section>
      )}
      {rows.map((row, rowIndex) => {
        const key = row.workspaceDraftKey;
        if (row.id != null || !key) return null;
        let binding = draftBindings.current.get(key);
        if (!binding) {
          const indexOfDraft = () =>
            (form.getFieldValue(name) as ShipmentRow[] | undefined)?.findIndex(
              (item) => item.workspaceDraftKey === key,
            ) ?? -1;
          binding = {
            form,
            companyPath: () => [...shipmentPath, indexOfDraft(), 'company'],
            setTokens: (tokens) => {
              const draftIndex = indexOfDraft();
              if (draftIndex !== -1)
                form.setFieldValue([...shipmentPath, draftIndex, WORKSPACE_SHIPMENT_DOCUMENTS], tokens);
            },
          };
          draftBindings.current.set(key, binding);
        }
        return (
          <div key={key} hidden={rowIndex !== index} style={{ marginTop: token.marginSM }}>
            <ScopedNativeBlock host={model} templateUid="lcwspagedocs" shipmentDraft={binding} />
          </div>
        );
      })}
      {shipmentId != null && (
        <Space direction="vertical" size={token.marginSM} style={{ width: '100%', marginTop: token.marginSM }}>
          <VehicleDocuments>
            <ScopedNativeBlock
              key={shipmentId}
              host={model}
              templateUid="lcwspagedocs"
              shipmentId={String(shipmentId)}
            />
          </VehicleDocuments>
        </Space>
      )}
    </div>
  );
}

/** The native subform owns inputs, selector, validation, ACL and the submit payload. */
export class LogisticsWorkspaceShipmentSubformModel extends SubFormListFieldModel {
  async change() {
    if (this.props.workspaceSelectionPending) return;
    const { resource, form, api } = this.context.blockModel.context;
    const name = this.props.name;
    const readRows = (): ShipmentRow[] => form.getFieldValue(name) ?? [];
    const known = new Set(readRows().flatMap(({ id }) => (id == null ? [] : [String(id)])));
    const selected: ShipmentRow[] = this.selectedRows.value;
    const ids = [...new Set(selected.flatMap(({ id }) => (id != null && !known.has(String(id)) ? [String(id)] : [])))];
    if (!ids.length) return;
    this.setProps('workspaceSelectionPending', true);
    setShipmentSelectionPending(resource, true);
    try {
      // Picker rows contain only the fields needed by its current columns.
      const records = await Promise.all(
        ids.map(async (id) => {
          const response = await api.request({
            url: 'shipments:get',
            method: 'get',
            params: { filterByTk: id, appends: [...SHIPMENT_REFERENCE_FIELDS] },
          });
          const record = response.data?.data as ShipmentRow | undefined;
          if (record?.id == null || String(record.id) !== id) throw new Error('Выбранная карточка ДТ недоступна.');
          return { ...record, __is_stored__: true };
        }),
      );
      const current = readRows();
      rememberSelectedShipments(resource, current, records);
      this.props.onChange([...current, ...records]);
    } catch {
      this.context.message.error('Не удалось загрузить данные выбранных карточек ДТ. Повторите выбор.');
    } finally {
      setShipmentSelectionPending(resource, false);
      this.setProps('workspaceSelectionPending', false);
    }
  }

  render() {
    return <WorkspaceShipmentSubform model={this} nativeFields={super.render()} />;
  }
}

export class LogisticsWorkspaceShipmentFoldGridModel extends LogisticsWorkspaceShipmentFieldsGridModel {
  render() {
    const fields = super.render();
    if (this.context.flowSettingsEnabled) return fields;
    const visible = (this.subModels.items ?? [])
      .filter((item) => item.use === 'FormItemModel' && this.isVisibleField(item))
      .map((item) => item.getStepParams('fieldSettings', 'init')?.fieldPath);
    if (this.subModels.items?.length && !visible.length) return <></>;
    return (
      <Collapse
        ghost
        style={{ borderTop: `1px solid ${this.context.themeToken.colorBorderSecondary}` }}
        items={[
          {
            key: 'fields',
            label: this.props.workspaceSectionTitle,
            extra: <SectionValue fields={visible} />,
            children: fields,
            forceRender: true,
          },
        ]}
      />
    );
  }
}

function SectionValue({ fields }: { fields: unknown[] }) {
  const row = React.useContext(ActiveShipment);
  if (!row) return null;
  for (const key of ['invoice_number', 'declaration_number', 'application_number']) {
    const value = row[key];
    if (fields.includes(key) && typeof value === 'string' && value.trim())
      return (
        <Typography.Text type="secondary">
          {key === 'application_number' ? 'ЗВ ' : ''}
          {value}
        </Typography.Text>
      );
  }
  return null;
}
