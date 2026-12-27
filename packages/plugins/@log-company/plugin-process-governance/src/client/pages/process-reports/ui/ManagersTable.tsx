/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { DownOutlined, RightOutlined } from '@ant-design/icons';
import { Card, Pagination, Tag, theme } from 'antd';
import dayjs from 'dayjs';
import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { LOGISTICS_STATUS_OPTIONS } from '../../../../shared/logistics';
import type { ReportGroup, ReportProcess, ReportTotals } from '../../../../shared/processReports';
import { WORKSPACE_PATH, WORKSPACE_RUN_VIEW_UID } from '../../../../shared/workspace';
import { formatValue, type Metric, metricKeys, metrics, rankedManagers } from '../model/reportData';

const pageSize = 5;

function ProcessRow({ item }: { item: ReportProcess }) {
  const [expanded, setExpanded] = useState(false);
  const target =
    WORKSPACE_PATH +
    '/view/' +
    WORKSPACE_RUN_VIEW_UID +
    '/tab/lcwsruntab/filterbytk/' +
    encodeURIComponent(item.runId + ':0');
  return (
    <li>
      <div className="lc-report-row">
        <div className="lc-report-number">
          <Link
            to={target}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={'Открыть процесс № ' + item.number + ' в новой вкладке'}
          >
            № {item.number}
          </Link>
          <span>{item.plates.join(', ') || '—'}</span>
        </div>
        <span className="lc-report-date">{dayjs(item.date).format('DD.MM.YYYY')}</span>
        <span className="lc-report-count">
          {item.vehicles} ТС · {item.cards} ДТ
        </span>
        <span className="lc-report-amount">
          <small>Инвойсы</small>
          {formatValue(item.invoices, 'invoices', true)}
        </span>
        <span className="lc-report-amount">
          <small>Платежи</small>
          {formatValue(item.payments, 'payments', true)}
        </span>
        {item.bills.length > 0 && (
          <button
            className="lc-report-chevron"
            type="button"
            aria-label={'Детализация сумм по процессу № ' + item.number}
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? <DownOutlined /> : <RightOutlined />}
          </button>
        )}
      </div>
      {expanded && (
        <ul className="lc-report-bills">
          {item.bills.map((bill) => {
            const status = LOGISTICS_STATUS_OPTIONS.find((option) => option.value === bill.status);
            return (
              <li key={bill.id}>
                <div>
                  <strong>ДТ № {bill.number || '—'}</strong>
                  {bill.invoiceNumber && <span> · Инвойс {bill.invoiceNumber}</span>}
                  {status && <Tag color={status.color}>{status.label}</Tag>}
                </div>
                <span className="lc-report-amount">
                  <small>Инвойс</small>
                  {formatValue(bill.invoices, 'invoices', true)}
                </span>
                <span className="lc-report-amount">
                  <small>Платежи</small>
                  {formatValue(bill.payments, 'payments', true)}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </li>
  );
}

function ProcessList({ group }: { group: ReportGroup }) {
  const [page, setPage] = useState(1);
  const first = (page - 1) * pageSize;
  return (
    <div className="lc-report-processes">
      <ul aria-label={'Процессы · ' + group.name}>
        {group.items.slice(first, first + pageSize).map((item) => (
          <ProcessRow key={item.number} item={item} />
        ))}
      </ul>
      <Pagination
        current={page}
        pageSize={pageSize}
        onChange={setPage}
        size="small"
        showSizeChanger={false}
        hideOnSinglePage
        total={group.items.length}
        showLessItems
        showTotal={(total, [from, to]) => from + '–' + to + ' из ' + total}
      />
    </div>
  );
}

interface TableProps {
  groups: ReportGroup[];
  colorFor: (id: string) => string;
  overall: ReportTotals;
  metric: Metric;
}

export function ManagersTable({ groups, colorFor, overall, metric }: TableProps) {
  const [open, setOpen] = useState<string>();
  const { token } = theme.useToken();
  const ordered = rankedManagers(groups, metric);
  const max = Math.max(1, ...ordered.map((group) => group.stats[metric]));
  function cells(stats: ReportTotals, color?: string) {
    return metricKeys.map((key) => {
      const selected = key === metric && Boolean(color);
      return (
        <td
          key={key}
          data-label={metrics[key].short + (metrics[key].unit ? ', ' + metrics[key].unit : '')}
          className={selected ? 'lc-report-sorted' : undefined}
        >
          <div>
            {selected && stats[key] >= 0 && (
              <span aria-hidden className="lc-report-bar">
                <span style={{ width: (100 * stats[key]) / max + '%', background: color }} />
              </span>
            )}
            {formatValue(stats[key], key)}
          </div>
        </td>
      );
    });
  }
  return (
    <Card size="small" title="Показатели по менеджерам" styles={{ body: { padding: 0 } }}>
      <table className="lc-report-table" aria-label="Показатели по менеджерам">
        <thead>
          <tr>
            <th scope="col">Менеджер</th>
            {metricKeys.map((key) => (
              <th key={key} scope="col" aria-sort={key === metric ? 'descending' : undefined}>
                {metrics[key].short}
                {metrics[key].unit ? ', ' + metrics[key].unit : ''}
                {key === metric ? ' ↓' : ''}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {ordered.map((group) => {
            const expanded = open === group.id;
            const color = colorFor(group.id);
            return (
              <React.Fragment key={group.id}>
                <tr className="lc-report-person" style={{ background: expanded ? token.colorPrimaryBg : undefined }}>
                  <th scope="row">
                    <button
                      type="button"
                      aria-expanded={expanded}
                      onClick={() => setOpen(expanded ? undefined : group.id)}
                    >
                      {expanded ? <DownOutlined /> : <RightOutlined />}
                      <span className="lc-report-dot" aria-hidden style={{ background: color }} />
                      {group.name}
                    </button>
                  </th>
                  {cells(group.stats, color)}
                </tr>
                {expanded && (
                  <tr className="lc-report-expanded">
                    <td colSpan={metricKeys.length + 1}>
                      <ProcessList group={group} />
                    </td>
                  </tr>
                )}
              </React.Fragment>
            );
          })}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row">Итого</th>
            {cells(overall)}
          </tr>
        </tfoot>
      </table>
    </Card>
  );
}
