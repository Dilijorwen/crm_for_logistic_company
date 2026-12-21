/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { App } from 'antd';
import { useEffect, useState } from 'react';
import type { FilterTemplate, SavedFilter } from '../../../../shared/filterTemplates';
import { isCompleteFilter } from './FilterTemplatesController';
import type { TableTemplateHost } from './TableTemplateHost';

export function useFilterTemplatePanel(model: TableTemplateHost) {
  const controller = model.templates;
  const state = controller.state;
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

  return {
    controller,
    state,
    selected,
    draft,
    setDraft,
    rename,
    setRename,
    name,
    changeName,
    complete,
    conflict,
    applying,
    busy,
    disabled,
    preview,
    submitLabel,
    choose,
    submit,
    remove,
    saveName,
  };
}
