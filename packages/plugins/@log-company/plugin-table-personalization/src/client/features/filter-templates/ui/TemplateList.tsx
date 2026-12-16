/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React, { useEffect, useState } from 'react';
import { CheckOutlined, DownOutlined, LeftOutlined, RightOutlined, UpOutlined } from '@ant-design/icons';
import { Badge, Button, Flex, Spin, Typography, theme } from 'antd';
import { observer } from '@nocobase/flow-engine';
import type { FilterTemplate } from '../../../../shared/filterTemplates';
import type { TableTemplateHost } from '../model/TableTemplateHost';

const TEMPLATES_PER_PAGE = 9;
const RELEASE_TEMPLATE_NAME = /^(Выпуск с ДП|Выпуск под обеспечение) \((.+)\)$/u;

interface TemplateListProps {
  model: TableTemplateHost;
  disabled: boolean;
  onChoose: (template: FilterTemplate) => Promise<boolean>;
}

export const TemplateList = observer(({ model, disabled, onChoose }: TemplateListProps) => {
  const { token } = theme.useToken();
  const state = model.templates.state;
  const templates = state.data?.templates ?? [];
  const selectedIndex = templates.findIndex((item) => item.id === state.selectedTemplateId);
  const selectedPage = Math.max(0, Math.floor(selectedIndex / TEMPLATES_PER_PAGE));
  const [page, setPage] = useState(selectedPage);
  const [expanded, setExpanded] = useState(false);
  const pages = Math.ceil(templates.length / TEMPLATES_PER_PAGE);
  const start = page * TEMPLATES_PER_PAGE;
  useEffect(() => setPage(selectedPage), [selectedPage, state.selectedTemplateId, pages]);

  async function choose(template: FilterTemplate) {
    if (await onChoose(template)) setExpanded(false);
  }

  return (
    <aside
      className="lc-filter-presets"
      style={{
        background: token.colorFillQuaternary,
        padding: token.paddingSM,
        borderColor: token.colorBorderSecondary,
      }}
    >
      <div className="lc-filter-list-title">
        <Typography.Text strong>Мои шаблоны</Typography.Text>
        <Typography.Text type="secondary"> {templates.length}</Typography.Text>
      </div>
      <Button
        className="lc-filter-list-toggle"
        type="text"
        block
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
      >
        Мои шаблоны ({templates.length}) {expanded ? <UpOutlined /> : <DownOutlined />}
      </Button>
      <div className="lc-filter-list-body" data-expanded={expanded}>
        {state.isLoading && <Spin size="small" aria-label="Загрузка шаблонов" />}
        {!state.isLoading && state.data && templates.length === 0 && (
          <Typography.Text type="secondary">Сохранённых шаблонов пока нет</Typography.Text>
        )}
        <div className="lc-filter-list" role="group" aria-label="Список шаблонов">
          {templates.slice(start, start + TEMPLATES_PER_PAGE).map((template) => {
            const active = template.id === state.selectedTemplateId;
            const [, category, detail] = RELEASE_TEMPLATE_NAME.exec(template.name) ?? [];
            const label = detail ? detail.charAt(0).toLocaleUpperCase('ru') + detail.slice(1) : template.name;
            return (
              <Button
                key={template.id}
                type="text"
                title={template.name}
                aria-label={template.name}
                aria-pressed={active}
                disabled={disabled}
                onClick={() => choose(template)}
                style={{
                  height: 'auto',
                  minHeight: token.controlHeight,
                  minWidth: 0,
                  textAlign: 'left',
                  whiteSpace: 'normal',
                  justifyContent: 'flex-start',
                  padding: token.paddingXS,
                  overflowWrap: 'anywhere',
                  ...(active && {
                    background: token.colorPrimaryBg,
                    color: token.colorPrimaryText,
                    borderColor: token.colorPrimaryBorder,
                  }),
                }}
              >
                <Badge aria-hidden="true" color={model.getTemplateColor?.(template) || token.colorTextQuaternary} />
                <span style={{ flex: 1, minWidth: 0 }}>
                  {category && (
                    <span style={{ display: 'block', fontSize: token.fontSizeSM, color: token.colorTextSecondary }}>
                      {category}
                    </span>
                  )}
                  <span style={{ display: 'block', fontWeight: active ? token.fontWeightStrong : undefined }}>
                    {label}
                  </span>
                </span>
                {active && <CheckOutlined aria-hidden="true" />}
              </Button>
            );
          })}
        </div>
        {pages > 1 && (
          <Flex
            align="center"
            justify="center"
            gap="small"
            role="navigation"
            aria-label="Страницы шаблонов"
            style={{ marginTop: token.marginSM }}
          >
            <Button
              size="small"
              icon={<LeftOutlined />}
              aria-label="Предыдущая страница шаблонов"
              disabled={!page || disabled}
              onClick={() => setPage(page - 1)}
            />
            <Typography.Text type="secondary" aria-live="polite">
              {page + 1} из {pages}
            </Typography.Text>
            <Button
              size="small"
              icon={<RightOutlined />}
              aria-label="Следующая страница шаблонов"
              disabled={page + 1 >= pages || disabled}
              onClick={() => setPage(page + 1)}
            />
          </Flex>
        )}
      </div>
    </aside>
  );
});
