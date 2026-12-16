/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React, { useEffect, useState } from 'react';
import { BookOutlined, CloseOutlined, UndoOutlined } from '@ant-design/icons';
import { Alert, App, Button, Flex, Input, Popconfirm, Typography, theme } from 'antd';
import { observer } from '@nocobase/flow-engine';
import type { FilterTemplate, SavedFilter } from '../../../../shared/filterTemplates';
import { emptyFilter } from '../../../../shared/filterTemplates';
import { isCompleteFilter } from '../model/FilterTemplatesController';
import type { TableTemplateHost } from '../model/TableTemplateHost';
import { TemplateFilterEditor } from './TemplateFilterEditor';
import { TemplateList } from './TemplateList';

const panelStyles = `
  .lc-filter-panel { display: grid; grid-template-columns: clamp(200px, 26%, 270px) minmax(0, 1fr); }
  .lc-filter-presets { border-inline-end: 1px solid; min-width: 0; }
  .lc-filter-list { display: grid; gap: 2px; }
  .lc-filter-list-body { margin-top: 8px; }
  .lc-filter-presets .lc-filter-list-toggle { display: none; }
  @container lc-filter (max-width: 720px) {
    .lc-filter-panel { grid-template-columns: minmax(0, 1fr); }
    .lc-filter-presets { border-inline-end: none; border-bottom: 1px solid; }
    .lc-filter-presets .lc-filter-list-toggle { display: flex; }
    .lc-filter-list-title, .lc-filter-list-body[data-expanded="false"] { display: none; }
    .lc-filter-list { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  }
  @container lc-filter (max-width: 480px) {
    .lc-filter-list { grid-template-columns: minmax(0, 1fr); }
  }
`;

export const FilterTemplatesToolbar = observer(({ model }: { model: TableTemplateHost }) => {
  const controller = model.templates;
  const identity = model.getPersonalizationIdentity();
  const owner = model.getPersonalizationOwner();
  if (!controller.state.isOpen || !controller.matches(identity, owner)) return null;
  return <FilterPanel key={JSON.stringify([identity, owner])} model={model} />;
});

const FilterPanel = observer(({ model }: { model: TableTemplateHost }) => {
  const controller = model.templates;
  const state = controller.state;
  const { token } = theme.useToken();
  const { message } = App.useApp();
  const templates = state.data?.templates ?? [];
  const selected = templates.find((item) => item.id === state.selectedTemplateId);
  const [destination, setDestination] = useState<{ name: string; id?: string; revision?: number }>();
  const [rename, setRename] = useState<string>();
  const [draft, setDraft] = useState<SavedFilter>(() => model.getAppliedFilter());
  const expected = destination ?? state.appliedTemplate;
  const name = state.data ? expected?.name ?? '' : '';
  const title = name.trim();
  const target = templates.find((item) => item.name === title);
  const conflict = Boolean(title) && (expected?.id !== target?.id || expected?.revision !== target?.revision);
  const complete = isCompleteFilter(draft);
  const changed = JSON.stringify(draft) !== JSON.stringify(model.getAppliedFilter());
  const preview = complete && changed;
  const applying = state.isApplying || state.isSaving;
  const busy = applying || state.isLoading || model.isTemplateOperationBlocked();
  const disabled = busy || rename !== undefined;
  const save = title && (!target || target !== selected || changed || model.hasTemplateViewChanges(target));
  const submitLabel = !save ? 'Применить' : target ? 'Обновить и применить' : 'Сохранить и применить';

  useEffect(() => {
    if (!selected) setRename(undefined);
  }, [selected]);

  useEffect(() => {
    if (applying) return;
    let active = true;
    const timer = setTimeout(
      () => {
        model.previewTemplateFilter(preview ? draft : undefined).catch(() => {
          if (active) state.error = 'Не удалось обновить предпросмотр. Проверьте условия фильтра';
        });
      },
      preview ? 300 : 0,
    );
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [model, state, draft, preview, applying]);

  useEffect(
    () => () => {
      if (!state.isOpen)
        model
          .previewTemplateFilter()
          .catch(() => message.warning('Не удалось обновить строки. Повторите загрузку таблицы'));
    },
    [model, state, message],
  );

  async function choose(template?: FilterTemplate): Promise<boolean> {
    if (!(await controller.apply(template?.id, () => model.applyTableTemplate(template)))) return false;
    setDestination(undefined);
    setDraft(model.getAppliedFilter());
    return true;
  }

  function changeName(value: string) {
    const item = templates.find((template) => template.name === value.trim());
    const applied = state.appliedTemplate;
    const version = applied && (applied.id === item?.id || applied.name === value.trim()) ? applied : item;
    setDestination({ name: value, id: version?.id, revision: version?.revision });
  }

  async function submit() {
    if (disabled || !complete || conflict) return;
    let id = target?.id;
    if (save) {
      const capture = () => model.captureTemplateSnapshot(draft);
      const success = target
        ? await controller.mutate('update', { id: target.id, revision: target.revision }, capture)
        : await controller.mutate('create', { name: title }, capture);
      if (!success) return;
      id = state.data?.templates.find((item) => item.name === title)?.id;
      if (!id) {
        state.error = 'Обновите список, чтобы проверить сохранённый шаблон';
        return;
      }
    }
    if (await controller.apply(id, () => model.applyTemplateFilter(draft))) {
      controller.close();
      if (save) message.success(target ? 'Шаблон обновлён' : 'Шаблон сохранён');
    }
  }

  async function saveName() {
    if (!selected || !rename?.trim()) return;
    const next = rename.trim();
    if (await controller.mutate('rename', { id: selected.id, revision: selected.revision, name: next })) {
      if (title === selected.name) setDestination(undefined);
      setRename(undefined);
      message.success('Шаблон переименован');
    }
  }

  async function remove() {
    if (selected && (await controller.mutate('delete', { id: selected.id, revision: selected.revision }))) {
      if (title === selected.name) setDestination(undefined);
      message.success('Шаблон удалён');
    }
  }

  return (
    <section
      aria-label="Фильтр и шаблоны"
      style={{
        container: 'lc-filter / inline-size',
        marginBottom: token.margin,
        borderRadius: token.borderRadiusLG,
        border: `1px solid ${token.colorBorderSecondary}`,
        background: token.colorBgContainer,
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented) return;
        event.stopPropagation();
        if (rename !== undefined) setRename(undefined);
        else controller.close();
      }}
    >
      <style>{panelStyles}</style>
      <div className="lc-filter-panel">
        <TemplateList model={model} disabled={disabled} onChoose={choose} />
        <Flex vertical gap="middle" style={{ padding: token.padding, minWidth: 0 }}>
          <Flex justify="space-between" align="center">
            <Typography.Text strong style={{ fontSize: token.fontSizeLG }}>
              {selected ? 'Настройки шаблона' : 'Новый фильтр'}
            </Typography.Text>
            <Button
              icon={<CloseOutlined />}
              type="text"
              aria-label="Закрыть фильтр без применения"
              disabled={applying}
              onClick={() => controller.close()}
            />
          </Flex>
          {state.error && (
            <Alert
              type="error"
              showIcon
              message={state.error}
              action={
                <Button size="small" disabled={busy} onClick={() => controller.reload()}>
                  Обновить список
                </Button>
              }
            />
          )}
          {conflict && !state.error && !busy && (
            <Alert
              type="warning"
              showIcon
              message="Шаблон изменён или удалён. Выберите его заново, укажите другое название или очистите поле для разового применения."
            />
          )}
          <label>
            <Flex align="center" gap="small" style={{ marginBottom: token.marginXS }}>
              <BookOutlined aria-hidden="true" />
              <Typography.Text>{selected ? 'Название шаблона' : 'Сохранить как шаблон'}</Typography.Text>
            </Flex>
            <Input
              aria-label="Название шаблона"
              placeholder="Например, очередь декларанта"
              autoComplete="off"
              value={name}
              onChange={(event) => changeName(event.target.value)}
              allowClear
              maxLength={100}
              disabled={disabled || !state.data}
              onPressEnter={(event) => {
                event.preventDefault();
                if (!event.nativeEvent.isComposing) submit();
              }}
            />
          </label>
          <div style={{ flex: 1, minWidth: 0 }}>
            <Flex align="center" gap="small" style={{ marginBottom: token.marginXS }}>
              <Typography.Text strong>Условия</Typography.Text>
              {preview && (
                <Typography.Text type="secondary" role="status">
                  Предпросмотр
                </Typography.Text>
              )}
              <Button
                size="small"
                type="text"
                style={{ marginInlineStart: 'auto' }}
                disabled={disabled || !draft.items.length}
                onClick={() => setDraft(emptyFilter())}
              >
                Очистить
              </Button>
            </Flex>
            <TemplateFilterEditor model={model} value={draft} onChange={setDraft} disabled={disabled} />
            {!complete && (
              <Typography.Text type="secondary">Заполните или удалите незавершённое условие</Typography.Text>
            )}
          </div>
          {selected && (
            <Flex align="center" gap="small" wrap="wrap" role="group" aria-label="Активный шаблон">
              {rename !== undefined ? (
                <>
                  <Input
                    aria-label="Новое название"
                    style={{ flex: '1 1 200px' }}
                    maxLength={100}
                    disabled={busy}
                    value={rename}
                    onChange={(event) => setRename(event.target.value)}
                    onPressEnter={saveName}
                  />
                  <Button
                    size="small"
                    disabled={busy || !rename.trim() || rename.trim() === selected.name}
                    onClick={saveName}
                  >
                    Сохранить название
                  </Button>
                  <Button size="small" disabled={busy} onClick={() => setRename(undefined)}>
                    Отмена
                  </Button>
                </>
              ) : (
                <>
                  <Typography.Text strong style={{ overflowWrap: 'anywhere' }}>
                    {selected.name}
                  </Typography.Text>
                  <Button size="small" type="text" disabled={busy} onClick={() => setRename(selected.name)}>
                    Переименовать
                  </Button>
                  <Popconfirm
                    title="Удалить шаблон?"
                    description="Текущий вид таблицы сохранится."
                    onConfirm={remove}
                    okText="Удалить"
                    cancelText="Отмена"
                    okButtonProps={{ danger: true, loading: state.isSaving }}
                  >
                    <Button size="small" type="text" danger disabled={busy}>
                      Удалить
                    </Button>
                  </Popconfirm>
                </>
              )}
            </Flex>
          )}
          <Flex
            align="center"
            justify="space-between"
            gap="small"
            wrap="wrap"
            style={{ paddingTop: token.paddingSM, borderTop: `1px solid ${token.colorBorderSecondary}` }}
          >
            <Button type="text" icon={<UndoOutlined aria-hidden="true" />} disabled={disabled} onClick={() => choose()}>
              Вернуть вид по умолчанию
            </Button>
            <Button type="primary" loading={applying} disabled={disabled || !complete || conflict} onClick={submit}>
              {submitLabel}
            </Button>
          </Flex>
        </Flex>
      </div>
    </section>
  );
});
