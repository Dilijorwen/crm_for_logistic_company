/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import {
  createBlockScopedEngine,
  FlowContext,
  FlowEngineProvider,
  FlowModelRenderer,
  FlowViewContextProvider,
  type CreateModelOptions,
} from '@nocobase/flow-engine';
import { Alert, Button, Skeleton, type FormInstance } from 'antd';
import React, { createContext, useContext, useEffect, useState } from 'react';
import { cloneDeep } from 'lodash';
import type { WorkspaceViewHost } from '../lib';

type TemplateCache = Map<string, Promise<CreateModelOptions>>;
const Templates = createContext<TemplateCache | undefined>(undefined);

export function NativeBlockTemplates({ children }: React.PropsWithChildren) {
  const [cache] = useState<TemplateCache>(() => new Map());
  return <Templates.Provider value={cache}>{children}</Templates.Provider>;
}

async function loadTemplate(host: WorkspaceViewHost, uid: string) {
  const options = await host.flowEngine.modelRepository?.findOne({ uid });
  if (!options || typeof options.use !== 'string') throw new Error('Не настроен блок рабочего списка');
  return options as CreateModelOptions;
}

// The designer schema is shared only while this editor is open. Each engine mutates its own copy.
async function getTemplate(host: WorkspaceViewHost, uid: string, cache?: TemplateCache) {
  if (!cache) return loadTemplate(host, uid);
  let pending = cache.get(uid);
  if (!pending) {
    pending = loadTemplate(host, uid).catch((error) => {
      cache.delete(uid);
      throw error;
    });
    cache.set(uid, pending);
  }
  return cloneDeep(await pending);
}

class BlockBoundary extends React.Component<React.PropsWithChildren<{ fallback: React.ReactNode }>> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

/** Isolates native form/view instances, never changing the parent engine's context. */
export function ScopedNativeBlock({
  host,
  templateUid,
  errorActions,
  runId,
  shipmentId,
  shipmentDraft,
  runDraft,
}: {
  host: WorkspaceViewHost;
  templateUid: string;
  errorActions?: React.ReactNode;
} & (
  | { runId: string; shipmentId?: never; shipmentDraft?: never; runDraft?: never }
  | { runId?: never; shipmentId: string; shipmentDraft?: never; runDraft?: never }
  | {
      runId?: never;
      shipmentId?: never;
      runDraft?: never;
      shipmentDraft: { form: FormInstance; companyPath(): (string | number)[]; setTokens(tokens: string[]): void };
    }
  | {
      runId?: never;
      shipmentId?: never;
      shipmentDraft?: never;
      runDraft: { joinRunId?: string; onClose(): void; onChange(value: unknown): Promise<void> };
    }
)) {
  const cache = useContext(Templates);
  const [revision, retry] = useState(0);
  const [failed, setFailed] = useState<string>();
  const withNavigation = Boolean(errorActions);
  const [content, setContent] = useState<React.ReactNode>(<Skeleton active />);
  useEffect(() => {
    let active = true;
    const id = shipmentId ?? runId;
    const collectionName = shipmentId || shipmentDraft ? 'shipments' : 'transport_runs';
    setFailed(undefined);
    let unsubscribe: (() => void) | undefined;
    setContent(<Skeleton active />);
    const engine = createBlockScopedEngine(host.flowEngine);
    const context = new FlowContext();
    context.addDelegate(host.context);
    context.defineProperty('engine', { value: engine });
    context.defineProperty('view', {
      value: {
        type: 'block',
        // Native submit uses onChange for the saved record and closes only its own view.
        ...(runDraft ? { close: runDraft.onClose } : {}),
        inputArgs: {
          dataSourceKey: 'main',
          collectionName,
          filterByTk: runDraft ? null : id,
          ...(runDraft ? { workspaceJoinRunId: runDraft.joinRunId, formData: {}, onChange: runDraft.onChange } : {}),
          workspaceRunId: runId ?? null,
          workspaceShipmentId: shipmentId ?? null,
          workspaceShipmentDraft: shipmentDraft,
          sourceId: null,
          associationName: null,
        },
      },
    });
    context.defineProperty('record', { value: runDraft ? undefined : { id } });
    context.defineProperty('collection', {
      get: () => host.context.dataSourceManager.getCollection('main', collectionName),
    });
    async function load() {
      try {
        const options = await getTemplate(host, templateUid, cache);
        if (!active) return;
        if (typeof options.use === 'string' && !engine.getModelClass(options.use)) {
          throw new Error('Модель блока не зарегистрирована');
        }
        const model = engine.createModel(options, { delegateToParent: false, delegate: context });
        if (withNavigation) {
          const onMount = (event: { model: unknown }) => {
            if (event.model === model && model.hidden) setFailed('Нет доступа к форме ТС.');
          };
          engine.emitter.on('model:mounted', onMount);
          unsubscribe = () => engine.emitter.off('model:mounted', onMount);
        }
        setContent(
          <FlowEngineProvider engine={engine}>
            <FlowViewContextProvider context={context}>
              <FlowModelRenderer model={model} showFlowSettings={false} showErrorFallback={!withNavigation} />
            </FlowViewContextProvider>
          </FlowEngineProvider>,
        );
      } catch (error) {
        console.error('Не удалось загрузить блок рабочего списка.', error);
        if (active) setFailed('Не удалось загрузить сведения.');
      }
    }
    load();
    return () => {
      active = false;
      unsubscribe?.();
      engine.unlinkFromStack();
    };
  }, [host, templateUid, runId, shipmentId, shipmentDraft, runDraft, cache, revision, withNavigation]);
  function reload() {
    setContent(<Skeleton active />);
    retry((value) => value + 1);
  }
  const failure = (
    <>
      {errorActions}
      <Alert
        type="error"
        showIcon
        message={failed ?? 'Не удалось загрузить сведения.'}
        action={<Button onClick={reload}>Повторить</Button>}
      />
    </>
  );
  if (failed) return failure;
  return withNavigation ? (
    <BlockBoundary key={revision} fallback={failure}>
      {content}
    </BlockBoundary>
  ) : (
    <>{content}</>
  );
}
