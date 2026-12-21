/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { DownOutlined, LinkOutlined, LoadingOutlined, RightOutlined } from '@ant-design/icons';
import { css, useCollectionManager } from '@nocobase/client';
import {
  asRecord,
  getInnermostRouteFilterByTk,
  isEmptyResourceKey,
  useRecordTarget,
  type ProcessModelContext,
} from '../../../shared/lib';
import { observer } from '@formily/react';
import { Alert, Button, Empty, Spin, Tag, theme as antdTheme } from 'antd';
import dayjs from 'dayjs';
import React, { useCallback, useMemo } from 'react';
import { LOGISTICS_STATUS_LABELS } from '../../../../shared/logistics';
import {
  MAX_DEPTH,
  TREE_ENTITY_CONFIG,
  edgeKey,
  type EdgeInfo,
  type ProcessRecord,
  type ProcessResourceKey,
  type TreeEntityKind,
  type UserRecord,
} from '../model/tree';
import { useRunTree } from '../model/useRunTree';

export type { TreeEntityKind } from '../model/tree';

type RunTreeBlockProps = {
  processId?: ProcessResourceKey | null;
  recordId?: ProcessResourceKey | null;
  entityKind?: TreeEntityKind;
  modelContext?: ProcessModelContext;
};

const statusFallbackLabels: Record<string, string> = LOGISTICS_STATUS_LABELS;

function userName(user?: UserRecord) {
  return user?.nickname || user?.username || '';
}

function formatDateTime(value?: string) {
  if (!value) {
    return '';
  }
  const date = dayjs(value);
  if (date.isSame(dayjs(), 'day')) {
    return `сегодня в ${date.format('HH:mm')}`;
  }
  return date.format('DD.MM.YYYY HH:mm');
}

function lastChangedLabel(node: ProcessRecord | undefined, entityKind: TreeEntityKind) {
  if (!node || node.inaccessible) {
    return `Последнее изменение: нет доступа к данным ${entityKind === 'run' ? 'ТС' : 'процесса'}`;
  }
  const changedBy = userName(node.updatedBy) || userName(node.createdBy);
  const changedAt = node.updatedAt || node.createdAt;
  if (!changedBy && !changedAt) {
    return 'Последнее изменение не указано';
  }
  return `Последнее изменение: ${changedBy || 'Пользователь'}, ${formatDateTime(changedAt) || 'дата не указана'}`;
}

function nodeTitle(node: ProcessRecord | undefined, entityKind: TreeEntityKind, fallback: string): string {
  if (!node) {
    return fallback;
  }
  if (entityKind === 'process') {
    return node.title || fallback;
  }
  return node.registration_number_input || node.vehicle?.registration_number || 'Транспортное средство';
}

function formatEdgeLabel(info?: EdgeInfo) {
  if (!info?.createdAt && !info?.createdBy) {
    return 'Автор связи не указан';
  }
  return `Связь добавил: ${userName(info.createdBy) || 'Пользователь'}, ${
    formatDateTime(info.createdAt) || 'дата не указана'
  }`;
}

function useStatusLabels(collectionName: string) {
  const collectionManager = useCollectionManager();
  return useMemo(() => {
    try {
      const collection = collectionManager?.getCollection?.(collectionName);
      const field =
        collection?.getField?.('status') ||
        collection?.fields?.find?.((item) => item?.name === 'status' || item?.options?.name === 'status');
      const configuredItems: unknown = field?.uiSchema?.enum || field?.options?.uiSchema?.enum;
      const items = Array.isArray(configuredItems) ? configuredItems : [];
      return items.reduce<Record<string, string>>((memo, item) => {
        const option = asRecord(item);
        if (!isEmptyResourceKey(option.value)) {
          memo[String(option.value)] = String(option.label ?? option.value);
        }
        return memo;
      }, {});
    } catch {
      return {};
    }
  }, [collectionManager, collectionName]);
}

export function resolveTreeRecordUrl(currentUrl: string, recordId: string) {
  const url = new URL(currentUrl);
  const pathSegments = url.pathname.split('/').filter(Boolean);
  for (let index = 0; index < pathSegments.length - 1; index += 1) {
    const segment = pathSegments[index].toLowerCase();
    if (segment === 'filterbytk' || segment === 'filter-by-tk' || segment === 'filterbytk[]') {
      pathSegments[index + 1] = encodeURIComponent(recordId);
      url.pathname = `/${pathSegments.join('/')}`;
      return `${url.pathname}${url.search}${url.hash}`;
    }
  }
  url.searchParams.set('filterByTk', recordId);
  return `${url.pathname}${url.search}${url.hash}`;
}

const blockClass = css`
  min-height: 260px;
  max-height: 680px;
  overflow: auto;

  .process-tree-shell {
    display: grid;
    gap: 12px;
  }

  .process-tree-heading {
    font-weight: 600;
    color: var(--process-tree-text);
  }

  .process-tree-forest {
    display: grid;
    gap: 10px;
  }

  .process-tree-section {
    display: grid;
    gap: 8px;
  }

  .process-tree-section-title {
    font-weight: 600;
    color: var(--process-tree-text);
  }

  .process-tree-row {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    gap: 8px;
    align-items: start;
  }

  .process-tree-card {
    width: 100%;
    min-width: 0;
    padding: 8px 10px;
    border: 1px solid var(--process-tree-border);
    border-radius: 6px;
    background: var(--process-tree-bg);
    color: var(--process-tree-text);
    text-align: left;
    cursor: pointer;
  }

  .process-tree-card:hover {
    border-color: var(--process-tree-primary);
  }

  .process-tree-card:disabled {
    color: var(--process-tree-text);
    cursor: default;
  }

  .process-tree-current {
    border-color: var(--process-tree-primary);
    background: var(--process-tree-current-bg);
  }

  .process-tree-title {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    min-width: 0;
    font-weight: 600;
    line-height: 1.35;
  }

  .process-tree-meta {
    margin-top: 4px;
    font-size: 12px;
    color: var(--process-tree-text-secondary);
    line-height: 1.45;
  }

  .process-tree-edge {
    margin: 4px 0 6px 24px;
    font-size: 12px;
    color: var(--process-tree-text-tertiary);
  }

  .process-tree-children {
    margin-left: 18px;
    padding-left: 12px;
    border-left: 1px solid var(--process-tree-border-secondary);
    display: grid;
    gap: 6px;
  }

  .process-tree-toggle {
    width: 22px;
    height: 22px;
    padding: 0;
    color: var(--process-tree-text-secondary);
  }
`;

function RunTreeBlockComponent({ processId, recordId, entityKind = 'run', modelContext }: RunTreeBlockProps) {
  const config = TREE_ENTITY_CONFIG[entityKind];
  const { token } = antdTheme.useToken();
  const statusLabels = useStatusLabels(entityKind === 'process' ? config.collection : '');
  const processTarget = useRecordTarget(
    config.collection,
    { kind: 'standalone', getRouteKey: getInnermostRouteFilterByTk },
    modelContext,
    recordId ?? processId,
  );
  const processKey = processTarget.key;
  const { treeData, loading, error, collapsed, rootIds, expandedAncestorIds, reset, toggleNode } = useRunTree(
    entityKind,
    processKey,
  );

  const themeStyle = useMemo(
    () =>
      ({
        '--process-tree-border': token.colorBorder,
        '--process-tree-border-secondary': token.colorBorderSecondary,
        '--process-tree-bg': token.colorBgContainer,
        '--process-tree-current-bg': token.colorFillTertiary,
        '--process-tree-primary': token.colorPrimaryBorder,
        '--process-tree-text': token.colorText,
        '--process-tree-text-secondary': token.colorTextSecondary,
        '--process-tree-text-tertiary': token.colorTextTertiary,
      }) as React.CSSProperties,
    [token],
  );

  const navigateToProcess = useCallback(
    (id: string) => {
      if (String(id) === String(processKey)) {
        return;
      }
      const url = typeof window === 'undefined' ? '' : resolveTreeRecordUrl(window.location.href, id);
      reset();
      if (url) {
        window.location.assign(url);
      }
    },
    [processKey, reset],
  );

  const getStatusLabel = useCallback(
    (value?: string) => {
      if (!value) {
        return 'не указан';
      }
      return statusLabels[value] || statusFallbackLabels[value] || value;
    },
    [statusLabels],
  );

  const renderCard = useCallback(
    (id: string, options: { current?: boolean; hasChildren?: boolean; forceExpanded?: boolean } = {}) => {
      const node = treeData?.nodes.get(id);
      const isCollapsed = options.forceExpanded ? false : !!collapsed[id];
      const parents = treeData?.parentsByChild.get(id) || [];
      const parentTitles = parents
        .map((parentId) => nodeTitle(treeData?.nodes.get(parentId), entityKind, ''))
        .filter(Boolean);
      return (
        <div className="process-tree-row" key={`row-${id}`}>
          {options.hasChildren ? (
            <Button
              className="process-tree-toggle"
              type="text"
              size="small"
              icon={isCollapsed ? <RightOutlined /> : <DownOutlined />}
              onClick={(event) => {
                event.stopPropagation();
                toggleNode(id);
              }}
              aria-label={isCollapsed ? 'Развернуть узел' : 'Свернуть узел'}
            />
          ) : (
            <span style={{ width: 22 }} />
          )}
          <button
            type="button"
            className={`process-tree-card ${options.current ? 'process-tree-current' : ''}`}
            onClick={() => navigateToProcess(id)}
            disabled={options.current || node?.inaccessible}
          >
            <div className="process-tree-title">
              <span>{nodeTitle(node, entityKind, config.inaccessibleLabel)}</span>
              {options.current ? <Tag color="processing">{config.currentLabel}</Tag> : null}
              {node?.inaccessible ? <Tag>Нет доступа</Tag> : null}
            </div>
            {entityKind === 'process' ? (
              <div className="process-tree-meta">
                Статус: {node?.inaccessible ? 'нет доступа' : getStatusLabel(node?.status)}
              </div>
            ) : null}
            <div className="process-tree-meta">{lastChangedLabel(node, entityKind)}</div>
            {parentTitles.length > 1 ? (
              <div className="process-tree-meta">Родители: {parentTitles.join(', ')}</div>
            ) : null}
          </button>
        </div>
      );
    },
    [
      collapsed,
      config.currentLabel,
      config.inaccessibleLabel,
      entityKind,
      getStatusLabel,
      navigateToProcess,
      toggleNode,
      treeData,
    ],
  );

  const renderEdge = useCallback(
    (parentId: string, childId: string) => {
      const info = treeData?.edgeInfo.get(edgeKey(parentId, childId));
      return (
        <div className="process-tree-edge" key={`edge-${parentId}-${childId}`}>
          <LinkOutlined /> {formatEdgeLabel(info)}
        </div>
      );
    },
    [treeData],
  );

  const renderBranch = useCallback(
    (id: string, depth = 0, branchPath: string[] = []): React.ReactNode => {
      if (!treeData || depth > MAX_DEPTH) {
        return null;
      }
      if (branchPath.includes(id)) {
        return (
          <Alert
            key={`cycle-${branchPath.join('-')}-${id}`}
            type="warning"
            message="Обнаружена циклическая связь. Часть дерева скрыта."
          />
        );
      }
      const children = treeData.childrenByParent.get(id) || [];
      const isCurrent = String(id) === String(processKey);
      const forceExpanded = isCurrent || expandedAncestorIds.has(id);
      const isCollapsed = forceExpanded ? false : !!collapsed[id];
      return (
        <div key={`branch-${branchPath.join('-')}-${id}`}>
          {renderCard(id, { current: isCurrent, hasChildren: children.length > 0, forceExpanded })}
          {!isCollapsed && children.length ? (
            <div className="process-tree-children">
              {children.map((childId) => (
                <div key={`child-${branchPath.join('-')}-${id}-${childId}`}>
                  {renderEdge(id, childId)}
                  {renderBranch(childId, depth + 1, [...branchPath, id])}
                </div>
              ))}
            </div>
          ) : null}
        </div>
      );
    },
    [collapsed, expandedAncestorIds, processKey, renderCard, renderEdge, treeData],
  );

  if (processTarget.status === 'loading') {
    return (
      <div style={{ display: 'flex', justifyContent: 'center', padding: 32 }}>
        <Spin indicator={<LoadingOutlined spin />} />
      </div>
    );
  }

  if (processTarget.status !== 'ready') {
    return <Alert type="info" showIcon message={config.missingLabel} />;
  }

  return (
    <div className={blockClass} style={themeStyle}>
      {error ? <Alert type="warning" showIcon message={error} style={{ marginBottom: 12 }} /> : null}
      {loading && !treeData ? (
        <div style={{ display: 'flex', justifyContent: 'center', padding: 32 }}>
          <Spin indicator={<LoadingOutlined spin />} />
        </div>
      ) : null}
      {!loading && !error && !treeData ? (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Дерево связей не найдено" />
      ) : null}
      {treeData ? (
        <div className="process-tree-shell">
          <div className="process-tree-heading">{config.heading}</div>
          {Array.from(new Set(treeData.warnings)).map((warning) => (
            <Alert key={warning} type="warning" showIcon message={warning} />
          ))}
          <div className="process-tree-forest">{rootIds.map((rootId) => renderBranch(rootId, 0, []))}</div>
        </div>
      ) : null}
    </div>
  );
}

export const RunTreeBlock = observer(RunTreeBlockComponent, {
  displayName: 'RunTreeBlock',
});
