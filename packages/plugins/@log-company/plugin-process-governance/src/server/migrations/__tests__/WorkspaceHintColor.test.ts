/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { expect, it } from 'vitest';
import { withHintColor } from '../20261216030000-workspace-hint-color';

it('отделяет цвет подсказки от цвета данных и сохраняет остальные настройки темы', () => {
  const token = { colorTextQuaternary: 'rgba(0,0,0,0.88)', colorPrimary: '#1677ff' };
  expect(withHintColor({ token }).token).toEqual({ ...token, colorTextPlaceholder: 'rgba(0,0,0,0.38)' });
  const config = { algorithm: ['compactAlgorithm', 'darkAlgorithm'], token };
  const styled = withHintColor(config);
  expect(styled).toEqual({ ...config, token: { ...token, colorTextPlaceholder: 'rgba(255,255,255,0.40)' } });
  expect(withHintColor(styled)).toEqual(styled);
});
