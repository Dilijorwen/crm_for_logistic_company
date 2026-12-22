/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { ConfigProvider } from 'antd';
import ruRU from 'antd/locale/ru_RU';
import { describe, expect, it, vi } from 'vitest';
import { ReferenceSelect } from '../ui/ReferenceSelect';

vi.mock('@nocobase/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@nocobase/client')>()),
  useAPIClient: () => ({}),
  useRequest: () => ({ data: { data: [], meta: { count: 0 } }, loading: false }),
}));

describe('выбор из справочника в карточке карго', () => {
  it('показывает стандартное пустое состояние на языке приложения', async () => {
    render(
      <ConfigProvider locale={ruRU}>
        <ReferenceSelect directory="russian_clients" />
      </ConfigProvider>,
    );

    fireEvent.mouseDown(screen.getByRole('combobox'));

    expect(await screen.findByText('Нет данных', { ignore: 'title, script, style' })).toBeTruthy();
  });
});
