/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import {
  useCollection,
  useCollectionManager,
  useCollectionRecord,
  useCurrentPopupRecord,
  useDataBlockProps,
  useFormBlockContext,
  useRecord,
} from '@nocobase/client';
import { getInnermostRouteFilterByTk, getPathRouteFilterByTkValues } from './getInnermostRouteFilterByTk';
import { getFlowModelPopupCollectionMode } from './getFlowModelPopupCollectionMode';
import {
  isEmptyResourceKey,
  isRecordCollection,
  normalizeFilterByTk,
  getKeyFromRecord,
  getCollectionRecordData,
  getRecordCollection,
  isUpdateFormBlock,
  isCreateFormBlock,
} from './recordContext';

import type { ProcessModelContext, ProcessTarget } from './recordContext';

export interface RecordViewArgs {
  collectionName?: string;
  filterByTk?: unknown;
}

type RecordRoute =
  | { kind: 'standalone'; getRouteKey: () => unknown }
  | { kind: 'popup'; viewInputArgs?: RecordViewArgs };

export function useRecordTarget(
  collectionName: string,
  route: RecordRoute,
  modelContext?: ProcessModelContext,
  explicitId?: string | number | null,
): ProcessTarget {
  const collectionManager = useCollectionManager();
  const collection = useCollection();
  const collectionRecord = useCollectionRecord<Record<string, unknown>>();
  const dataBlockProps = useDataBlockProps();
  const formBlockContext = useFormBlockContext();
  const popupRecord = useCurrentPopupRecord();
  const recordContext = useRecord<Record<string, unknown>>();
  const viewInputArgs = route.kind === 'popup' ? route.viewInputArgs : undefined;
  const isRecordView = viewInputArgs?.collectionName === collectionName;
  const viewRecordKey = normalizeFilterByTk(viewInputArgs?.filterByTk);
  const targetCollection = getRecordCollection(collectionManager, collectionName, collection);
  const formBlockCollection = formBlockContext?.collectionName || dataBlockProps?.collection || collection;
  const isRecordFormBlock = isRecordCollection(collectionName, formBlockCollection);
  const formBlockIsCreate = isRecordFormBlock && isCreateFormBlock(formBlockContext);
  const formBlockIsUpdate = isRecordFormBlock && isUpdateFormBlock(formBlockContext, dataBlockProps);
  const popupCollectionMode =
    route.kind === 'popup' ? getFlowModelPopupCollectionMode(modelContext?.model, collectionName) : undefined;
  const isCreatePopup = popupCollectionMode === 'create';

  if (formBlockIsCreate || isCreatePopup || (isRecordView && isEmptyResourceKey(viewRecordKey))) {
    return {
      status: 'new',
      source: formBlockIsCreate ? 'form-create' : isRecordView ? 'view-create' : 'create-popup',
    };
  }

  if (formBlockIsUpdate) {
    const formCandidates = [
      { source: 'form-record', record: getCollectionRecordData(formBlockContext?.formRecord) },
      { source: 'form-current-values', record: formBlockContext?.form?.values },
      { source: 'form-initial-values', record: formBlockContext?.form?.initialValues },
      { source: 'form-service-data', record: formBlockContext?.service?.data?.data },
    ];

    for (const candidate of formCandidates) {
      if (!candidate.record) {
        continue;
      }
      const key = getKeyFromRecord(collectionManager, collectionName, targetCollection, candidate.record);
      if (!isEmptyResourceKey(key)) {
        return { status: 'ready', key, source: candidate.source };
      }
    }
  }

  const candidates = [
    { source: 'edit-popup', collection: popupRecord?.collection, record: popupRecord?.value },
    { source: 'record-context', collection: collection || modelContext?.collection, record: recordContext },
    {
      source: 'collection-record',
      collection: collection || dataBlockProps?.collection,
      record: collectionRecord?.data,
      isNew: collectionRecord?.isNew,
    },
    { source: 'model-context', collection: modelContext?.collection, record: modelContext?.record },
  ];

  for (const candidate of candidates) {
    if (!isRecordCollection(collectionName, candidate.collection, candidate.record)) {
      continue;
    }
    const key = getKeyFromRecord(collectionManager, collectionName, candidate.collection, candidate.record);
    if (!isEmptyResourceKey(key)) {
      return { status: 'ready', key, source: candidate.source };
    }
  }

  if (!isEmptyResourceKey(explicitId)) {
    return { status: 'ready', key: explicitId, source: 'explicit-prop' };
  }

  if (isRecordView && !isEmptyResourceKey(viewRecordKey)) {
    return { status: 'ready', key: viewRecordKey, source: 'flow-view' };
  }

  const nestedPopupRouteKeys = route.kind === 'popup' ? getPathRouteFilterByTkValues() : [];
  if (nestedPopupRouteKeys.length > 1) {
    return {
      status: 'ready',
      key: nestedPopupRouteKeys[nestedPopupRouteKeys.length - 1],
      source: 'nested-popup-route',
    };
  }

  const hasRecordContext =
    isRecordFormBlock ||
    popupCollectionMode === 'record' ||
    candidates.some((candidate) => isRecordCollection(collectionName, candidate.collection, candidate.record));
  const isNewRecord = candidates.some(
    (candidate) => candidate.isNew && isRecordCollection(collectionName, candidate.collection, candidate.record),
  );

  if (isNewRecord) {
    return { status: 'new', source: 'form-record' };
  }

  const routeKey = normalizeFilterByTk(
    route.kind === 'standalone' ? route.getRouteKey() : getInnermostRouteFilterByTk(),
  );
  if (popupCollectionMode === 'record' && !isEmptyResourceKey(routeKey)) {
    return { status: 'ready', key: routeKey, source: 'popup-route' };
  }

  const fallbackKey = normalizeFilterByTk(
    dataBlockProps?.filterByTk ??
      dataBlockProps?.params?.filterByTk ??
      formBlockContext?.params?.filterByTk ??
      modelContext?.filterByTk ??
      modelContext?.params?.filterByTk,
  );
  if (hasRecordContext && !isEmptyResourceKey(fallbackKey)) {
    return { status: 'ready', key: fallbackKey, source: 'filterByTk' };
  }

  if ((hasRecordContext || route.kind === 'standalone') && !isEmptyResourceKey(routeKey)) {
    return { status: 'ready', key: routeKey, source: 'route' };
  }

  if (formBlockIsUpdate || (dataBlockProps?.action === 'get' && hasRecordContext)) {
    return { status: 'loading', source: 'form-record' };
  }

  return { status: 'missing' };
}
