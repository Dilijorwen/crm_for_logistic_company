/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { Card, Empty, Flex, theme } from 'antd';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { type ChartSeries, chartNumber, chartScale } from './reportChartScale';
import './reportCharts.less';

export type { ChartSeries };

interface ChartProps {
  title: string;
  unit: string;
  series: ChartSeries[];
  period?: string;
}

function Bars({ series, unit }: Pick<ChartProps, 'series' | 'unit'>) {
  const totals = series.map(({ total }) => total);
  const min = Math.min(0, ...totals);
  const extent = Math.max(0, ...totals) - min || 1;
  return (
    <div className="lc-report-chart__bars">
      {series.map(({ color, name, total }, index) => (
        <React.Fragment key={index}>
          <span>{name}</span>
          <div
            style={{
              background: color,
              marginLeft: `${(100 * (Math.min(0, total) - min)) / extent}%`,
              width: `${(100 * Math.abs(total)) / extent}%`,
              height: 7,
              borderRadius: 4,
            }}
          />
          <strong>{chartNumber(total, unit)}</strong>
        </React.Fragment>
      ))}
    </div>
  );
}

function Trend({ title, unit, period, series, active }: ChartProps & { active?: number }) {
  const { token } = theme.useToken();
  const plot = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  const [cursor, setCursor] = useState<number>();
  useEffect(() => {
    const element = plot.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(180, Math.floor(entry.contentRect.width))));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const { x, y, left, span, ticks, labels, paths } = useMemo(() => chartScale(series, width), [series, width]);
  const last = Math.max(...series.map(({ points }) => points.length)) - 1;
  const index = Math.min(cursor ?? 0, last);
  const cursorX = x(index, last + 1);
  // При сравнении календарных месяцев у периодов может отличаться число дней.
  const values = series.map(({ color, points, name }, id) => {
    const sample = Math.round((index / last) * (points.length - 1));
    const { label, value } = points[sample];
    return { color, id, date: label, label: period ? name : label, value, x: x(sample, points.length) };
  });
  const selected = active === undefined ? values : values.filter(({ id }) => id === active);
  const shown = selected.length > 5 ? [...selected].sort((a, b) => b.value - a.value).slice(0, 5) : selected;
  const date = period ? values[0].date : '';
  const description = selected.map(({ label, value }) => `${label} — ${chartNumber(value, unit)}`).join(', ');
  function inspect(event: React.PointerEvent<SVGSVGElement>) {
    const bounds = event.currentTarget.getBoundingClientRect();
    if (!bounds.width) return;
    const relative = ((event.clientX - bounds.left) * width) / bounds.width;
    setCursor(Math.max(0, Math.min(last, Math.round(((relative - left) / span) * last))));
  }

  function onKeyDown(event: React.KeyboardEvent<SVGSVGElement>) {
    const keys: Record<string, number | undefined> = {
      ArrowLeft: Math.max(0, index - 1),
      ArrowDown: Math.max(0, index - 1),
      ArrowRight: Math.min(last, index + 1),
      ArrowUp: Math.min(last, index + 1),
      Home: 0,
      End: last,
      Escape: undefined,
    };
    if (Object.prototype.hasOwnProperty.call(keys, event.key)) {
      event.preventDefault();
      setCursor(keys[event.key]);
    }
  }

  return (
    <div ref={plot} className="lc-report-chart__plot">
      <svg
        width="100%"
        height={188}
        viewBox={`0 0 ${width} 188`}
        aria-label={title}
        role="slider"
        tabIndex={0}
        aria-valuemin={0}
        aria-valuemax={last}
        aria-valuenow={index}
        aria-valuetext={`${date} ${description}`.trim()}
        onPointerMove={inspect}
        onPointerDown={inspect}
        onPointerLeave={(event) => {
          if (event.pointerType !== 'touch') setCursor(undefined);
        }}
        onFocus={() => setCursor((position) => position ?? 0)}
        onBlur={() => setCursor(undefined)}
        onKeyDown={onKeyDown}
      >
        <g fill={token.colorTextSecondary} fontSize={11}>
          {ticks.map((tick) => (
            <g key={tick}>
              <line
                x1={left}
                x2={left + span}
                y1={y(tick)}
                y2={y(tick)}
                stroke={token.colorBorderSecondary}
                strokeDasharray={tick ? '3 4' : undefined}
              />
              <text x={left - 8} y={y(tick) + 4} textAnchor="end">
                {chartNumber(tick)}
              </text>
            </g>
          ))}
          {labels.map((tick) => (
            <text key={tick.x} x={tick.x} y={181} textAnchor="middle">
              {tick.label}
            </text>
          ))}
        </g>
        {!period && <path d={`${paths[0]}L${left + span} ${y(0)}H${left}Z`} fill={series[0].color} opacity={0.08} />}
        {cursor !== undefined && <line x1={cursorX} x2={cursorX} y1={10} y2={158} stroke={token.colorBorder} />}
        {series
          .map(({ color, points }, id) => {
            const previous = !period && id === 1;
            return (
              <g key={id} fill={color} opacity={active === undefined || active === id ? 1 : 0.12}>
                <path
                  d={paths[id]}
                  stroke={color}
                  strokeWidth={previous ? 1.8 : 2.2}
                  strokeDasharray={previous ? '5 4' : undefined}
                  fill="none"
                  strokeLinecap="round"
                />
                <circle cx={x(points.length - 1, points.length)} cy={y(points[points.length - 1].value)} r={3} />
                {cursor !== undefined && (
                  <circle
                    cx={values[id].x}
                    cy={y(values[id].value)}
                    r={4.5}
                    stroke={token.colorBgContainer}
                    strokeWidth={1.5}
                  />
                )}
              </g>
            );
          })
          .reverse()}
      </svg>
      {cursor !== undefined && (
        <div
          className="lc-report-chart__tooltip"
          aria-hidden="true"
          style={{
            background: token.colorBgElevated,
            boxShadow: token.boxShadowSecondary,
            borderRadius: token.borderRadius,
            [cursorX > width / 2 ? 'right' : 'left']: Math.min(cursorX, width - cursorX, Math.max(0, width - 302)) + 6,
          }}
        >
          {date && <strong>{date}</strong>}
          {shown.map(({ color, label, value, id }) => (
            <div className="lc-report-chart__row" key={id}>
              <span className="lc-report-chart__key">
                <span className="lc-report-chart__dot" style={{ background: color }} />
                {label}
              </span>
              <strong>{chartNumber(value, unit)}</strong>
            </div>
          ))}
          {selected.length > shown.length && <span>Ещё {selected.length - shown.length}</span>}
        </div>
      )}
    </div>
  );
}

function ChartPanel({ title, unit, period, series }: ChartProps) {
  const { token } = theme.useToken();
  const [selected, setSelected] = useState<number>();
  const [hovered, setHovered] = useState<number>();
  const hasTrend = series.some(({ points }) => points.length > 1);
  const heading = unit ? `${title}, ${unit}` : title;
  const legend = hasTrend && (
    <div className="lc-report-chart__legend">
      {series.map(({ name, color, total }, index) =>
        period ? (
          <button
            key={index}
            type="button"
            className="lc-report-chart__key"
            aria-pressed={selected === index}
            onMouseEnter={() => setHovered(index)}
            onMouseLeave={() => setHovered(undefined)}
            onClick={() => setSelected(selected === index ? undefined : index)}
          >
            <span className="lc-report-chart__dot" style={{ background: color }} />
            <span style={{ color: token.colorTextSecondary }}>{name}</span>
            <strong>{chartNumber(total, unit)}</strong>
          </button>
        ) : (
          <span key={index} className="lc-report-chart__key">
            <span style={{ width: 18, borderTop: `2px ${index ? 'dashed' : 'solid'} ${color}` }} />
            <span style={{ color: token.colorTextSecondary }}>{name}</span>
            <strong>{chartNumber(total, unit)}</strong>
          </span>
        ),
      )}
    </div>
  );
  return (
    <Card size="small" className="lc-report-chart">
      <section aria-label={heading}>
        <Flex justify="space-between" align="center" wrap gap={6}>
          <h3>{heading}</h3>
          {period ? (
            <span style={{ fontSize: token.fontSizeSM, color: token.colorTextSecondary }}>{period}</span>
          ) : (
            legend
          )}
        </Flex>
        {period && legend}
        {!series[0]?.points.length ? (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="За этот период данных нет" />
        ) : hasTrend ? (
          <Trend title={heading} unit={unit} period={period} series={series} active={hovered ?? selected} />
        ) : (
          <Bars series={series} unit={unit} />
        )}
      </section>
    </Card>
  );
}

export function ReportCharts({
  title,
  unit,
  current,
  previous,
  managers,
}: {
  title: string;
  unit: string;
  current: ChartSeries;
  previous?: ChartSeries;
  managers: ChartSeries[];
}) {
  const overall = previous?.points.length ? [current, previous] : [current];
  return (
    <>
      <ChartPanel title={title} unit={unit} series={overall} />
      <ChartPanel
        key={managers.map(({ name }) => name).join('|')}
        title={`${title} по менеджерам`}
        unit={unit}
        period={current.name}
        series={managers.filter(({ points }) => points.length)}
      />
    </>
  );
}
