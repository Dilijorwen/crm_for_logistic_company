/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import {
  CarOutlined,
  FileTextOutlined,
  FolderOpenOutlined,
  DollarOutlined,
  ReloadOutlined,
  WalletOutlined,
} from '@ant-design/icons';
import { findRouteBySchemaUid, useAllAccessDesktopRoutes } from '@nocobase/client';
import { Alert, Button, Card, DatePicker, Empty, Flex, Result, Select, Skeleton, theme, Tooltip } from 'antd';
import React, { useState } from 'react';
import { WORKSPACE_REPORTS_UID } from '../../../../shared/workspace';
import type { ProcessReport, ReportTotals } from '../../../../shared/processReports';
import {
  buildSeries,
  chartStep,
  formatValue,
  type Metric,
  metricKeys,
  metrics,
  type Period,
  periodCaption,
  previousPeriod,
  reportToday,
  totals,
} from '../model/reportData';
import { useReport } from '../model/useReport';
import { ManagersTable } from './ManagersTable';
import { ReportCharts } from './ReportCharts';
import './processReports.less';

const icons = {
  processes: FolderOpenOutlined,
  vehicles: CarOutlined,
  cards: FileTextOutlined,
  invoices: DollarOutlined,
  payments: WalletOutlined,
};

function Indicators({
  current,
  previous,
  metric,
  select,
  filled,
}: {
  current: ReportTotals;
  previous: ReportTotals;
  metric: Metric;
  select: (key: Metric) => void;
  filled: Partial<Record<Metric, number>>;
}) {
  return (
    <Card size="small" styles={{ body: { padding: 4 } }}>
      <div role="group" aria-label="Показатель для графиков и сортировки менеджеров" className="lc-report-metrics">
        {metricKeys.map((key) => {
          const { label, unit } = metrics[key];
          const Icon = icons[key];
          const change = previous[key]
            ? Math.round(((current[key] - previous[key]) * 100) / Math.abs(previous[key]))
            : null;
          return (
            <button key={key} type="button" aria-pressed={metric === key} onClick={() => select(key)}>
              <span>
                <Icon aria-hidden />
                {label}
                {unit ? ', ' + unit : ''}
              </span>
              <strong>{formatValue(current[key], key)}</strong>
              <small>
                {(filled[key] ?? current.cards) < current.cards ? (
                  'Заполнено ' + filled[key] + ' из ' + current.cards + ' ДТ'
                ) : change === null ? (
                  'Ранее ' + formatValue(previous[key], key, true)
                ) : (
                  <>
                    <b className={change > 0 ? 'positive' : change < 0 ? 'negative' : ''}>
                      {change > 0 ? '+' : ''}
                      {change}%
                    </b>{' '}
                    к прошлому периоду
                  </>
                )}
              </small>
            </button>
          );
        })}
      </div>
    </Card>
  );
}

function ReportContent({
  result,
  period,
  metric,
  select,
}: {
  result: ProcessReport;
  period: Period;
  metric: Metric;
  select: (key: Metric) => void;
}) {
  const { token } = theme.useToken();
  const previous = previousPeriod(period);
  const overall = totals(result.current);
  const step = chartStep(period);
  const colors = [
    token.colorPrimary,
    token.cyan,
    token.purple,
    token.orange,
    token.magenta,
    token.green,
    token.geekblue,
    token.volcano,
    token.lime,
    token.gold,
  ];
  const colorById = new Map(result.managers.map((manager, index) => [manager.id, colors[index % colors.length]]));
  const colorFor = (id: string) => colorById.get(id) ?? token.colorPrimary;
  const sharedProcesses = result.groups.reduce((n, group) => n + group.items.length, 0) > overall.processes;
  const bills = new Map(
    result.groups.flatMap((group) => group.items.flatMap((item) => item.bills.map((bill) => [bill.id, bill] as const))),
  );
  const filled = {
    invoices: [...bills.values()].filter((bill) => bill.invoices !== null).length,
    payments: [...bills.values()].filter((bill) => bill.payments !== null).length,
  };
  return (
    <>
      <Indicators
        metric={metric}
        select={select}
        current={overall}
        previous={totals(result.previous)}
        filled={filled}
      />
      {result.undatedProcesses > 0 && (
        <Alert showIcon type="warning" message={'Без даты создания не учтено процессов — ' + result.undatedProcesses} />
      )}
      {overall.processes || result.previous.length ? (
        <>
          <ReportCharts
            title={metrics[metric].label}
            unit={metrics[metric].unit}
            current={buildSeries(result.current, period, step, metric, periodCaption(period), token.colorPrimary)}
            previous={buildSeries(
              result.previous,
              previous,
              step,
              metric,
              periodCaption(previous),
              token.colorTextTertiary,
            )}
            managers={result.groups.map((group) =>
              buildSeries(group.items, period, step, metric, group.name, colorFor(group.id)),
            )}
          />
          {sharedProcesses && (
            <div className="lc-report-note">
              В общем итоге процессы и карточки ДТ, общие для нескольких менеджеров, учтены один раз.
            </div>
          )}
          {result.groups.length > 0 && (
            <ManagersTable groups={result.groups} metric={metric} overall={overall} colorFor={colorFor} />
          )}
        </>
      ) : (
        <Card>
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="За выбранный период процессов не найдено" />
        </Card>
      )}
      <div role="status" className="lc-report-note">
        {metrics[metric].label} за {periodCaption(period)} — {formatValue(overall[metric], metric, true)}. Сравнение с
        периодом {periodCaption(previous)}.
      </div>
    </>
  );
}

function NoAccess() {
  return <Result status="403" title="Нет доступа к отчёту" subTitle="Обратитесь к администратору." />;
}

function ReportDashboard() {
  const { token } = theme.useToken();
  const today = reportToday();
  const [query, setQuery] = useState<{ period: Period; managers: string[] }>(() => ({
    period: [today.startOf('month'), today.endOf('month').startOf('day')],
    managers: [],
  }));
  const [metric, select] = useState<Metric>('processes');
  const { choices, result, error, reload } = useReport(query);
  if (error === 'forbidden') return <NoAccess />;
  const month = today.startOf('month');
  const quarter = month.subtract(month.month() % 3, 'month');
  return (
    <div
      className="lc-reports"
      style={
        {
          background: token.colorBgLayout,
          color: token.colorText,
          '--r-surface': token.colorBgContainer,
          '--r-line': token.colorBorderSecondary,
          '--r-muted': token.colorTextSecondary,
          '--r-soft': token.colorFillQuaternary,
          '--r-accent': token.colorPrimary,
          '--r-tint': token.colorPrimaryBg,
          '--r-ring': token.colorPrimaryBorder,
          '--r-success': token.colorSuccessText,
          '--r-error': token.colorErrorText,
        } as React.CSSProperties
      }
    >
      <div className="lc-report-content">
        <header>
          <div>
            <h1>Таможенное оформление</h1>
            <div className="lc-report-note">По дате создания процесса · Владивосток</div>
          </div>
          <Flex className="lc-report-filters" wrap gap={8}>
            <DatePicker.RangePicker
              value={query.period}
              format="DD.MM.YYYY"
              allowClear={false}
              placeholder={['Дата начала', 'Дата окончания']}
              presets={[
                { label: 'Сегодня', value: [today, today] },
                { label: '7 дней', value: [today.subtract(6, 'day'), today] },
                { label: '30 дней', value: [today.subtract(29, 'day'), today] },
                { label: 'Этот месяц', value: [month, month.endOf('month')] },
                { label: 'Прошлый месяц', value: [month.subtract(1, 'month'), month.subtract(1, 'day')] },
                { label: 'Этот квартал', value: [quarter, quarter.add(3, 'month').subtract(1, 'day')] },
                { label: 'Этот год', value: [today.startOf('year'), today.endOf('year')] },
              ]}
              onChange={(dates) => {
                if (dates?.[0] && dates[1])
                  setQuery({ ...query, period: [dates[0].startOf('day'), dates[1].startOf('day')] });
              }}
            />
            <Select
              mode="multiple"
              aria-label="Менеджеры"
              placeholder="Все менеджеры"
              optionFilterProp="label"
              allowClear
              maxCount={200}
              maxTagCount="responsive"
              className="lc-report-select"
              value={query.managers}
              options={choices.map((manager) => ({ value: manager.id, label: manager.name }))}
              onChange={(managers) => setQuery({ ...query, managers })}
            />
            <Tooltip title="Обновить отчёт">
              <Button
                aria-label="Обновить отчёт"
                icon={<ReloadOutlined />}
                onClick={reload}
                disabled={!result && !error}
              />
            </Tooltip>
          </Flex>
        </header>
        {error ? (
          <Alert
            type="error"
            showIcon
            message="Не удалось загрузить отчёт"
            action={<Button onClick={reload}>Повторить</Button>}
          />
        ) : result ? (
          <ReportContent result={result} period={query.period} metric={metric} select={select} />
        ) : (
          <Card aria-busy="true">
            <Skeleton active paragraph={{ rows: 7 }} />
          </Card>
        )}
      </div>
    </div>
  );
}

export function ProcessReportsPage() {
  const { allAccessRoutes } = useAllAccessDesktopRoutes();
  return findRouteBySchemaUid(WORKSPACE_REPORTS_UID, allAccessRoutes) ? <ReportDashboard /> : <NoAccess />;
}
