/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { cleanup, render, screen } from '@testing-library/react';
import { ConfigProvider, Tag, theme, Tooltip } from 'antd';
import React from 'react';
import { afterEach, expect, it } from 'vitest';
import { AssociationTooltipTheme } from '../WorkspaceScopedSelectFieldModel';

afterEach(cleanup);

it('applies the active theme to the portal containing overflow names, including its arrow and tags', async () => {
  const dark = { algorithm: theme.darkAlgorithm };
  const token = theme.getDesignToken(dark);
  render(
    <ConfigProvider theme={dark}>
      <AssociationTooltipTheme>
        <Tooltip
          open
          color="#fff"
          overlayInnerStyle={{ background: '#fff', color: '#000' }}
          title={<Tag style={{ background: '#fafafa' }}>Сотрудник</Tag>}
        >
          <span>+2...</span>
        </Tooltip>
      </AssociationTooltipTheme>
    </ConfigProvider>,
  );
  const tag = await screen.findByText('Сотрудник');
  const tooltip = tag.closest('.ant-tooltip');
  const rules = Array.from(document.styleSheets)
    .flatMap((sheet) => Array.from(sheet.cssRules))
    .filter((rule): rule is CSSStyleRule => {
      const selector = 'selectorText' in rule ? rule.selectorText : undefined;
      return (
        typeof selector === 'string' &&
        Array.from(tooltip?.classList ?? []).some((name) => name.startsWith('css-') && selector.startsWith('.' + name))
      );
    });
  function stylesFor(node: Element | null) {
    return rules
      .filter((rule) => node?.matches(rule.selectorText))
      .map((rule) => rule.cssText)
      .join(' ');
  }
  expect(stylesFor(tooltip)).toContain('--antd-arrow-background-color: ' + token.colorBgElevated);
  expect(stylesFor(tooltip?.querySelector('.ant-tooltip-inner') ?? null)).toContain(token.colorBgElevated);
  expect(stylesFor(tag)).toContain(token.colorText);
});
