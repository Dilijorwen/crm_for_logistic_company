/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { type CreateFormModel, DividerItemModel } from '@nocobase/client';
import { observer, type SingleRecordResource, useFlowViewContext } from '@nocobase/flow-engine';
import { PlusOutlined } from '@ant-design/icons';
import { Alert, Button, Popconfirm, Skeleton, Space, Tabs, Typography, theme } from 'antd';
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { WorkspaceProcessVehicle } from '../../../../shared/workspace';
import { ProcessRelations } from './ProcessRelations';
import {
  WorkspaceEditorHeader,
  VehicleActionsTarget,
  NativeBlockTemplates,
  ScopedNativeBlock,
  VehiclePanel,
  SharedShipmentNavigation,
  VehicleKeyContext,
  transportIcon,
  useShipmentNavigation,
  useWorkspaceCargo,
} from '../../../shared/ui';
import {
  bindVehicleForm,
  SharedShipmentEdits,
  vehicleDocumentTokens,
  recordId,
  reexportLinks,
  useWorkspaceProcess,
  type VehicleDraftGroup,
  type WorkspaceViewHost,
} from '../../../shared/lib';

interface ProcessProps {
  host: WorkspaceViewHost;
  runId?: string;
  data?: ReturnType<typeof useWorkspaceProcess>['data'];
}
interface ProcessState extends ProcessProps {
  active: string;
  requested: string;
  activate(key: string): void;
  spare?: string;
  panels: string[];
  detached: WorkspaceProcessVehicle[];
  group: VehicleDraftGroup;
  saving: boolean;
  allowed: boolean;
  select(key: string): void;
  add(): void;
  remove(key: string): void;
  saved(value: unknown): Promise<void>;
}
const EditorContext = createContext<ProcessState | null>(null);
const firstDraft = 'draft-1';
const isDraft = (key: string) => key.startsWith('draft-');

interface ProcessLayoutProps {
  host?: WorkspaceViewHost;
  title: React.ReactNode;
  onBack?: () => void;
}

export const ProcessLayout = observer(
  ({ host, title, onBack, children }: React.PropsWithChildren<ProcessLayoutProps>) => {
    const [target, setTarget] = useState<HTMLDivElement | null>(null);
    const view = useFlowViewContext();
    const { token } = theme.useToken();
    const params = host?.context.view?.navigation?.viewParams;
    const tab = params ? params.tabUid : host?.context.model?.props.tabActiveKey;
    return (
      <VehicleActionsTarget.Provider value={target}>
        <WorkspaceEditorHeader
          label="Навигация по процессу"
          paddingInline={view?.isMobileLayout ? token.paddingXS : view?.themeToken?.marginBlock ?? token.paddingLG}
          backLabel="К списку процессов"
          onBack={onBack}
          title={title}
          actions={<div ref={setTarget} hidden={Boolean(tab && tab !== 'lcwsruntab')} />}
        />
        {children}
      </VehicleActionsTarget.Provider>
    );
  },
);

export function ProcessEditor({
  host,
  runId,
  onBack,
  children,
}: React.PropsWithChildren<{ host: WorkspaceViewHost; runId: string; onBack?: () => void }>) {
  const { data, error, retry } = useWorkspaceProcess(host, runId);
  return (
    <VehicleEditor host={host} runId={runId} data={data}>
      <ProcessLayout
        host={host}
        onBack={onBack}
        title={
          error ? (
            <Alert
              type="warning"
              message="Не удалось загрузить состав процесса"
              action={<Button onClick={retry}>Повторить</Button>}
            />
          ) : data ? (
            'Процесс' + (data.trip.number ? ' №' + data.trip.number : '')
          ) : (
            <Skeleton.Input active />
          )
        }
      >
        {children}
      </ProcessLayout>
    </VehicleEditor>
  );
}

export function NewProcessEditor({ host, children }: React.PropsWithChildren<{ host: WorkspaceViewHost }>) {
  return (
    <VehicleEditor host={host}>
      <ProcessForm>{children}</ProcessForm>
    </VehicleEditor>
  );
}

function VehicleEditor({ host, runId, data, children }: React.PropsWithChildren<ProcessProps>) {
  const initial = runId ?? firstDraft;
  const [active, setActive] = useState(initial);
  const [panels, setPanels] = useState([initial]);
  const [nextDraft, setNextDraft] = useState(runId ? 1 : 2);
  const [requested, request] = useState(initial);
  const previous = useRef<WorkspaceProcessVehicle[]>([]);
  const [detached, setDetached] = useState<WorkspaceProcessVehicle[]>([]);
  const select = useCallback((key: string) => {
    setPanels((current) => (current.includes(key) ? current : [...current, key]));
    request(key);
  }, []);
  const [saving, setSaving] = useState(false);
  const [group] = useState<VehicleDraftGroup>(() => ({
    keys: [],
    forms: new Map(),
    select,
    saving: false,
    onSavingChange: setSaving,
    edits: new SharedShipmentEdits(),
  }));
  useLayoutEffect(() => {
    const vehicles = data?.trip.vehicles;
    if (!vehicles) return;
    const ids = new Set(vehicles.map(({ id }) => id));
    const removed = previous.current.filter(({ id }) => !ids.has(id));
    const unsaved = removed.filter(({ id }) => {
      const form = group.forms.get(id);
      return form && (form.model.getUserModifiedFields().size || vehicleDocumentTokens(form.resource));
    });
    const members = [...vehicles, ...unsaved];
    previous.current = members;
    setDetached(unsaved);
    // A freshly created vehicle may not be in the previous response yet. Remove only known, departed members.
    const departed = new Set(removed.map(({ id }) => id));
    setPanels((current) => [
      ...new Set([...current.filter((key) => !departed.has(key)), ...members.map(({ id }) => id)]),
    ]);
    if (departed.size) {
      setActive((key) => (departed.has(key) ? initial : key));
      request((key) => (departed.has(key) ? initial : key));
    }
  }, [data, group, initial]);
  useLayoutEffect(() => {
    group.keys = panels.filter(isDraft);
  }, [group, panels]);
  const [allowed, setAllowed] = useState(false);
  useEffect(() => {
    let mounted = true;
    async function check() {
      const resource = { dataSourceKey: 'main', resourceName: 'transport_runs' };
      try {
        const create = await host.context.aclCheck({ ...resource, actionName: 'create' });
        const access =
          create &&
          (!runId || (await host.context.aclCheck({ ...resource, actionName: 'update', recordPkValue: runId })));
        if (mounted) setAllowed(Boolean(access));
      } catch {
        if (mounted) setAllowed(false);
      }
    }
    check();
    return () => {
      mounted = false;
    };
  }, [host, runId]);

  // Prepare one blank form. It only joins validation and saving when the user adds it.
  const spare = allowed ? 'draft-' + nextDraft : undefined;
  function add() {
    if (!spare || group.saving) return;
    select(spare);
    setNextDraft((value) => value + 1);
  }
  function remove(key: string) {
    if (group.saving || !isDraft(key) || key === initial) return;
    const remaining = panels.filter((panel) => panel !== key);
    setPanels(remaining);
    const previous = remaining.filter(isDraft).pop() ?? initial;
    setActive(previous);
    request(previous);
  }
  const saved = useCallback(
    async (value: unknown) => {
      if (value === undefined) return;
      if (!runId) {
        host.context.view?.inputArgs?.onChange?.(value);
        return;
      }
      const records = Array.isArray(value) ? value : [value];
      const ids = records
        .map(recordId)
        .filter((id) => id != null)
        .map(String);
      setPanels((current) => [...new Set([...current.filter((key) => !isDraft(key)), ...ids])]);
      const drafts = group.keys;
      request((current) => (isDraft(current) ? ids[drafts.indexOf(current)] ?? ids[0] ?? runId : current));
      if (!ids.length) host.context.message.warning('ТС создано. Выберите его в списке процесса.');
    },
    [host, runId, group],
  );
  return (
    <EditorContext.Provider
      value={{
        host,
        runId,
        data,
        active,
        requested,
        activate: setActive,
        spare,
        panels,
        detached,
        group,
        saving,
        allowed,
        select,
        add,
        remove,
        saved,
      }}
    >
      {children}
    </EditorContext.Provider>
  );
}

export function ProcessForm({ children }: React.PropsWithChildren) {
  const editor = useContext(EditorContext);
  if (!editor) return <>{children}</>;
  const keys = new Set(editor.panels);
  if (editor.spare) keys.add(editor.spare);
  // Retain a just-saved form until its new record arrives.
  keys.add(editor.active);
  const vehicles = vehicleTabs(editor);
  return (
    <SharedShipmentNavigation
      graph={!editor.runId || Boolean(editor.data?.trip.vehicles?.length && !editor.detached.length)}
      cardNumbers={editor.data?.trip.cardNumbers}
      vehicles={vehicles}
      selectVehicle={editor.select}
      edits={editor.group.edits}
    >
      <ProcessRelations host={editor.host} data={editor.data} active={editor.active} saving={editor.saving}>
        <NativeBlockTemplates>
          {[...keys].map((key) => (
            <VehicleKeyContext.Provider key={key} value={key}>
              <VehiclePanel
                active={editor.active === key}
                saving={editor.saving || (editor.active === key && !editor.panels.includes(key))}
              >
                {key === (editor.runId ?? firstDraft) ? (
                  children
                ) : isDraft(key) ? (
                  <VehicleDraft editor={editor} />
                ) : (
                  <ScopedNativeBlock
                    host={editor.host}
                    templateUid="lcwsrunform"
                    runId={key}
                    errorActions={<VehicleNavigation />}
                  />
                )}
              </VehiclePanel>
            </VehicleKeyContext.Provider>
          ))}
        </NativeBlockTemplates>
      </ProcessRelations>
    </SharedShipmentNavigation>
  );
}

function VehicleDraft({ editor }: { editor: ProcessState }) {
  const { host, runId, saved } = editor;
  const draft = useMemo(
    () => ({
      joinRunId: runId,
      onChange: saved,
      onClose: () => {
        if (!runId) host.context.view?.close?.();
      },
    }),
    [host, runId, saved],
  );
  return (
    <ScopedNativeBlock host={host} templateUid="lcwscreaterun" runDraft={draft} errorActions={<VehicleNavigation />} />
  );
}

export function ProcessTree({ children }: React.PropsWithChildren) {
  const editor = useContext(EditorContext);
  if (!editor || editor.active === editor.runId) return <>{children}</>;
  if (isDraft(editor.active))
    return <Typography.Text type="secondary">Дерево будет доступно после сохранения ТС.</Typography.Text>;
  return <ScopedNativeBlock key={editor.active} host={editor.host} templateUid="lcwsruntree" runId={editor.active} />;
}

export class LogisticsWorkspaceVehicleSectionModel extends DividerItemModel {
  vehicleForms?: VehicleDraftGroup;
  cargoModified = false;

  // NocoBase walks the original page when closing. Scoped sibling forms live outside that tree.
  getUserModifiedFields() {
    const changed = new Set<string>();
    if (this.cargoModified) changed.add('cargo_orders');
    this.vehicleForms?.forms.forEach(({ model, resource }, key) => {
      if (model.getUserModifiedFields().size || vehicleDocumentTokens(resource)) changed.add(key);
    });
    return changed;
  }

  render() {
    return (
      <>
        <VehicleSection section={this} resource={this.context.resource} model={this.context.blockModel} />
        <div className="lc-vehicle-divider">{super.render()}</div>
      </>
    );
  }
}

function VehicleSection({
  section,
  resource,
  model,
}: {
  section: LogisticsWorkspaceVehicleSectionModel;
  resource?: SingleRecordResource;
  model?: CreateFormModel;
}) {
  const editor = useContext(EditorContext);
  const key = useContext(VehicleKeyContext);
  const group = editor?.group;
  const cargo = useWorkspaceCargo();
  useLayoutEffect(() => {
    section.cargoModified = Boolean(cargo?.dirty || cargo?.saving);
    return () => {
      section.cargoModified = false;
    };
  }, [cargo?.dirty, cargo?.saving, section]);
  const reserved = !editor?.panels.includes(key);
  useLayoutEffect(() => {
    if (reserved || !group || !model || !resource) return;
    section.vehicleForms = group;
    const unbind = bindVehicleForm(group, key, { model, resource });
    return () => {
      section.vehicleForms = undefined;
      unbind();
    };
  }, [group, key, model, resource, section, reserved]);
  return <VehicleNavigation />;
}

function VehicleNavigation() {
  const editor = useContext(EditorContext);
  const key = useContext(VehicleKeyContext);
  const activate = editor?.activate;
  const selected = editor?.requested === key && editor.active !== key;
  // The native divider mounts after the form is ready, including for a preloaded hidden tab.
  useLayoutEffect(() => {
    if (selected) activate?.(key);
  }, [activate, selected, key]);
  if (!editor || editor.active !== key) return null;
  return <ProcessVehicles {...editor} />;
}

function vehicleTabs({ data, panels }: ProcessState) {
  const vehicles = data?.trip.vehicles ?? [];
  const drafts = panels.filter(isDraft);
  return vehicles
    .map((vehicle) => ({
      key: vehicle.id,
      shipmentIds: vehicle.shipmentIds,
      label: vehicle.registration_number || 'Транспортное средство',
    }))
    .concat(drafts.map((key, index) => ({ key, label: 'Новое ТС ' + (index + 1), shipmentIds: [] })));
}

function ProcessVehicles(editor: ProcessState) {
  const graph = useShipmentNavigation()?.graph;
  const { data, runId, active, requested, allowed, select, add, remove } = editor;
  const { token } = theme.useToken();
  const items = [
    ...vehicleTabs(editor),
    ...editor.detached.map(({ id, registration_number }) => ({
      key: id,
      label: (registration_number || 'ТС') + ' · вне процесса',
    })),
  ];
  const outside = editor.detached.find((vehicle) => vehicle.id === active);
  const links = data ? reexportLinks(data.trip, active) : [];
  return (
    <section aria-label="Транспортные средства процесса" aria-busy={requested !== active} style={{ minWidth: 0 }}>
      <div className={graph ? 'lc-process-cap' : undefined}>
        {graph && (
          <h3 className="lc-process-title">
            {transportIcon(data?.trip.vehicles?.find((vehicle) => vehicle.id === active)?.transport_type)}
            {isDraft(active) ? 'Новое ТС' : 'Транспортное средство'}
          </h3>
        )}
        <Space wrap>
          {allowed && (
            <Button
              aria-label="Добавить ТС"
              type={graph ? 'primary' : 'default'}
              ghost={graph}
              icon={<PlusOutlined />}
              onClick={add}
            >
              Добавить ТС
            </Button>
          )}
          {isDraft(active) && (runId || active !== firstDraft) && (
            <Popconfirm
              title="Убрать черновик ТС?"
              description="Введённые данные и файлы этого ТС не сохранятся."
              okText="Убрать"
              cancelText="Отмена"
              onConfirm={() => remove(active)}
            >
              <Button>Убрать черновик</Button>
            </Popconfirm>
          )}
          {requested !== active && (
            <Typography.Text type="secondary" role="status">
              Загрузка ТС…
            </Typography.Text>
          )}
        </Space>
      </div>
      {items.length > 0 && (
        <Tabs activeKey={active} onTabClick={select} items={items.map(({ key, label }) => ({ key, label }))} />
      )}
      {outside && (
        <Alert
          type="warning"
          message="ТС больше не входит в этот процесс. Сохраните оставшиеся правки отдельно для этого ТС."
        />
      )}
      {!graph &&
        links.map((link) => (
          <Typography.Link key={link.id} onClick={() => select(link.id)}>
            {link.title}
          </Typography.Link>
        ))}
      {!graph && (
        <Typography.Title level={5} style={{ margin: token.marginSM + 'px 0 0' }}>
          {isDraft(active) ? 'Новое ТС' : 'Транспортное средство'}
        </Typography.Title>
      )}
    </section>
  );
}
