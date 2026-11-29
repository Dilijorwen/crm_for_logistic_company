/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React, { useEffect, useRef, useState } from 'react';
import { CheckOutlined, LeftOutlined, RightOutlined, UndoOutlined } from '@ant-design/icons';
import { Alert, App, Badge, Button, Flex, Form, Input, Popconfirm, Spin, Typography, theme } from 'antd';
import type { InputRef } from 'antd';
import { observer } from '@nocobase/flow-engine';
import type { FilterTemplate } from '../../../../shared/filterTemplates';
import type { TableTemplateHost } from '../model/TableTemplateHost';

const TEMPLATES_PER_PAGE = 9;
const RELEASE_TEMPLATE_NAME = /^(Выпуск с ДП|Выпуск под обеспечение) \((.+)\)$/u;

export const FilterTemplatesToolbar = observer(({ model, isOpen }: { model: TableTemplateHost; isOpen: boolean }) => {
  const controller = model.templates;
  const state = controller.state;
  const identity = model.getPersonalizationIdentity();
  const identityKey = JSON.stringify(identity);
  const ownerKey = model.getPersonalizationOwner();
  const [renaming, setRenaming] = useState(false);
  const [page, setPage] = useState(1);
  const nameInput = useRef<InputRef>(null);
  const [form] = Form.useForm<{ name: string }>();
  const { message } = App.useApp();
  const { token } = theme.useToken();
  const current = controller.matches(identity, ownerKey) ? state.data : null;
  const templates = current?.templates || [];
  const selected = templates.find((template) => template.id === state.selectedTemplateId);
  const defaultViewApplied = Boolean(current && state.selectedTemplateId === null);
  const pageCount = Math.max(1, Math.ceil(templates.length / TEMPLATES_PER_PAGE));
  const currentPage = Math.min(page, pageCount);
  const pageStart = (currentPage - 1) * TEMPLATES_PER_PAGE;
  const isBusy = state.isLoading || state.isSaving || state.isApplying || model.isTemplateOperationBlocked();

  useEffect(() => {
    if (isOpen) controller.activate(model.getPersonalizationIdentity(), ownerKey);
  }, [controller, model, identityKey, ownerKey, isOpen]);

  useEffect(() => {
    setRenaming(false);
    setPage(1);
    form.setFields([{ name: 'name', value: '', errors: [] }]);
  }, [form, ownerKey, identityKey, isOpen]);

  useEffect(() => {
    setPage((value) => Math.min(value, pageCount));
  }, [pageCount]);

  function clearName(): void {
    form.setFields([{ name: 'name', value: '', errors: [] }]);
    nameInput.current?.focus();
  }

  function startRename(): void {
    if (!selected) return;
    form.setFieldsValue({ name: selected.name });
    setRenaming(true);
    nameInput.current?.focus();
  }

  async function saveName(values: { name: string }): Promise<void> {
    const name = values.name.trim();
    const existing = templates.find((template) => template.name === name);
    const target = renaming ? selected : existing;
    if (renaming && !target) return;
    const capture = () => model.captureTemplateSnapshot();
    const success = target
      ? renaming
        ? await controller.mutate('rename', { id: target.id, revision: target.revision, name })
        : await controller.mutate('update', { id: target.id, revision: target.revision }, capture)
      : await controller.mutate('create', { name }, capture);
    if (!success) return;
    const saved = state.data?.templates || [];
    const index = saved.findIndex((template) => template.name === name);
    if (index !== -1) {
      state.selectedTemplateId = saved[index].id;
      setPage(Math.floor(index / TEMPLATES_PER_PAGE) + 1);
    }
    message.success(renaming ? 'Шаблон переименован' : 'Шаблон сохранён');
    setRenaming(false);
    clearName();
  }

  async function update(): Promise<void> {
    if (
      selected &&
      (await controller.mutate('update', { id: selected.id, revision: selected.revision }, () =>
        model.captureTemplateSnapshot(),
      ))
    ) {
      message.success('Вид таблицы в шаблоне обновлён');
    }
  }

  async function remove(): Promise<void> {
    if (selected && (await controller.mutate('delete', { id: selected.id, revision: selected.revision }))) {
      state.selectedTemplateId = undefined;
      message.success('Шаблон удалён');
    }
  }

  async function choose(template?: FilterTemplate): Promise<void> {
    await controller.apply(template?.id, () => model.applyTableTemplate(template));
  }

  return (
    <Flex vertical gap="middle" style={{ width: 'min(640px, calc(100vw - 48px))' }}>
      <Flex align="center" gap="small">
        <Typography.Text strong style={{ fontSize: token.fontSizeLG }}>
          Шаблоны таблицы
        </Typography.Text>
        {state.isLoading && <Spin size="small" aria-label="Загрузка шаблонов" />}
      </Flex>
      {state.error && (
        <Alert
          type="error"
          showIcon
          message={state.error}
          action={
            <Button size="small" disabled={isBusy} onClick={() => controller.reload()}>
              Обновить список
            </Button>
          }
        />
      )}
      <section
        aria-label="Активный вид таблицы"
        style={{
          background: token.colorFillQuaternary,
          border: `1px solid ${token.colorBorderSecondary}`,
          borderRadius: token.borderRadiusLG,
          padding: token.paddingSM,
        }}
      >
        <Flex align="center" gap="small">
          {(selected || defaultViewApplied) && (
            <CheckOutlined
              aria-hidden="true"
              style={{
                background: token.colorPrimaryBg,
                borderRadius: token.borderRadius,
                color: token.colorPrimaryText,
                padding: token.paddingXS,
              }}
            />
          )}
          <Flex vertical aria-live="polite" style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
            <Typography.Text type="secondary" style={{ fontSize: token.fontSizeSM }}>
              Активный вид
            </Typography.Text>
            <Typography.Text strong>
              {selected?.name ?? (defaultViewApplied ? 'Вид по умолчанию' : 'Шаблон не выбран')}
            </Typography.Text>
          </Flex>
        </Flex>
        {selected && (
          <Flex gap="small" wrap="wrap" style={{ marginTop: token.marginXS }}>
            <Button size="small" type="text" disabled={isBusy || renaming} onClick={update}>
              Обновить шаблон
            </Button>
            <Button size="small" type="text" disabled={isBusy || renaming} onClick={startRename}>
              Переименовать
            </Button>
            <Popconfirm
              title="Удалить шаблон?"
              description="Текущий вид таблицы сохранится."
              onConfirm={remove}
              okText="Удалить"
              cancelText="Отмена"
              okButtonProps={{ danger: true, loading: state.isSaving }}
              getPopupContainer={(trigger) => trigger.parentElement || trigger}
            >
              <Button size="small" type="text" danger disabled={isBusy || renaming}>
                Удалить
              </Button>
            </Popconfirm>
          </Flex>
        )}
      </section>
      <Flex vertical gap="small">
        <Flex align="center" justify="space-between" gap="small" wrap="wrap">
          <Typography.Text strong>Сохранённые шаблоны</Typography.Text>
          {pageCount > 1 && (
            <Flex align="center" gap="small" role="navigation" aria-label="Страницы шаблонов">
              <Button
                size="small"
                icon={<LeftOutlined aria-hidden="true" />}
                aria-label="Предыдущая страница шаблонов"
                disabled={currentPage === 1 || isBusy || renaming}
                onClick={() => setPage(currentPage - 1)}
              />
              <Typography.Text type="secondary" aria-live="polite">
                {currentPage} из {pageCount}
              </Typography.Text>
              <Button
                size="small"
                icon={<RightOutlined aria-hidden="true" />}
                aria-label="Следующая страница шаблонов"
                disabled={currentPage === pageCount || isBusy || renaming}
                onClick={() => setPage(currentPage + 1)}
              />
            </Flex>
          )}
        </Flex>
        {templates.length > 0 && (
          <div
            role="group"
            aria-label="Список шаблонов"
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
              gridAutoRows: '1fr',
              gap: token.marginXS,
            }}
          >
            {templates.slice(pageStart, pageStart + TEMPLATES_PER_PAGE).map((template) => {
              const active = template.id === selected?.id;
              const [, category, detail] = RELEASE_TEMPLATE_NAME.exec(template.name) ?? [];
              const label = detail ? detail.charAt(0).toLocaleUpperCase('ru') + detail.slice(1) : template.name;
              return (
                <Button
                  key={template.id}
                  title={template.name}
                  aria-label={template.name}
                  aria-pressed={active}
                  disabled={isBusy || renaming}
                  onClick={() => choose(template)}
                  style={{
                    alignItems: 'flex-start',
                    justifyContent: 'flex-start',
                    height: '100%',
                    minHeight: 56,
                    minWidth: 0,
                    padding: '8px clamp(4px, 1.5vw, 12px)',
                    gap: token.marginXXS,
                    textAlign: 'left',
                    whiteSpace: 'normal',
                    overflowWrap: 'anywhere',
                    ...(active && { borderColor: token.colorPrimaryBorder, background: token.colorPrimaryBg }),
                  }}
                >
                  <Badge aria-hidden="true" color={model.getTemplateColor?.(template) || token.colorTextQuaternary} />
                  <span style={{ minWidth: 0 }}>
                    {category && (
                      <span style={{ display: 'block', fontSize: token.fontSizeSM, color: token.colorTextSecondary }}>
                        {category}
                      </span>
                    )}
                    <span
                      style={{
                        display: 'block',
                        fontWeight: token.fontWeightStrong,
                        color: active ? token.colorPrimaryText : undefined,
                      }}
                    >
                      {label}
                    </span>
                  </span>
                </Button>
              );
            })}
          </div>
        )}
        {current?.templates.length === 0 && (
          <Typography.Text type="secondary">Сохранённых шаблонов пока нет</Typography.Text>
        )}
        <div>
          <Button
            type="text"
            icon={<UndoOutlined aria-hidden="true" />}
            disabled={!current || isBusy || renaming}
            onClick={() => choose()}
          >
            Вернуть вид по умолчанию
          </Button>
        </div>
      </Flex>
      <Form
        form={form}
        layout="vertical"
        onFinish={saveName}
        disabled={!current || isBusy}
        style={{
          display: 'flex',
          alignItems: 'end',
          flexWrap: 'wrap',
          gap: token.marginXS,
          paddingTop: token.paddingSM,
          borderTop: `1px solid ${token.colorBorderSecondary}`,
        }}
      >
        <Form.Item
          label={renaming ? 'Новое название' : 'Название шаблона'}
          name="name"
          style={{ flex: '1 1 220px', marginBottom: 0 }}
          rules={[
            { required: true, whitespace: true, message: 'Введите название шаблона' },
            { max: 100, message: 'Не более 100 символов' },
          ]}
        >
          <Input ref={nameInput} maxLength={100} placeholder="Например, очередь декларанта" />
        </Form.Item>
        <Flex gap="small" wrap="wrap">
          <Button type="primary" htmlType="submit" loading={state.isSaving}>
            {renaming ? 'Сохранить название' : 'Сохранить текущий вид'}
          </Button>
          {renaming && (
            <Button
              disabled={state.isSaving}
              onClick={() => {
                setRenaming(false);
                clearName();
              }}
            >
              Отмена
            </Button>
          )}
        </Flex>
      </Form>
    </Flex>
  );
});
