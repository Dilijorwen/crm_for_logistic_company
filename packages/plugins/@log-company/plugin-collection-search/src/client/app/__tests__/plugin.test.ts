/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { FlowModel } from '@nocobase/flow-engine';
import { CollectionField, FlowEngine, MultiRecordResource } from '@nocobase/flow-engine';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { App } from 'antd';
import { createElement } from 'react';
import { describe, expect, it } from 'vitest';
import { CollectionSearchActionModel, getConfigurableSearchFields } from '../../features/collection-search';
import { canConfigureCollectionSearch } from '../plugin';

describe('collection search settings visibility', () => {
  const searchModel = Object.create(CollectionSearchActionModel.prototype) as FlowModel;
  const otherModel = {} as FlowModel;

  it('shows search action settings only to root', () => {
    expect(canConfigureCollectionSearch(searchModel, 'root')).toBe(true);
    expect(canConfigureCollectionSearch(searchModel, 'member')).toBe(false);
  });

  it('does not change settings visibility for other models', () => {
    expect(canConfigureCollectionSearch(otherModel, 'member')).toBe(true);
  });
});

describe('collection search field settings', () => {
  it('offers meaningful scalar and relation fields and excludes technical fields', () => {
    const fields = getConfigurableSearchFields({
      getFields: () => [
        { name: 'id', type: 'snowflakeId', interface: 'integer', primaryKey: true },
        { name: 'vehicle_id', type: 'bigInt', interface: 'integer', isForeignKey: true },
        { name: 'comment', type: 'text', interface: 'textarea', uiSchema: { title: 'Комментарий' } },
        {
          name: 'vehicle',
          type: 'belongsTo',
          interface: 'm2o',
          target: 'vehicles',
          targetCollection: { options: { titleField: 'plate_number' } },
          targetCollectionTitleField: { type: 'string' },
          uiSchema: { title: 'Машина' },
        },
        { name: 'warehouse', type: 'belongsTo', interface: 'm2o', target: 'warehouses' },
        { name: 'files', type: 'belongsToMany', interface: 'attachment', target: 'attachments' },
        { name: 'sort', type: 'sort', interface: 'sort' },
      ],
    });

    expect(fields).toEqual([
      { key: 'comment', title: 'Комментарий' },
      { key: 'vehicle', title: 'Машина' },
    ]);
  });

  it('excludes technical keys from real FlowEngine fields while offering ordinary numbers', () => {
    const fields = [
      new CollectionField({
        name: 'id',
        type: 'integer',
        interface: 'integer',
        primaryKey: true,
        uiSchema: { title: 'Идентификатор' },
      }),
      new CollectionField({
        name: 'vehicle_id',
        type: 'bigInt',
        interface: 'integer',
        isForeignKey: true,
        uiSchema: { title: 'Идентификатор машины' },
      }),
      new CollectionField({ name: 'invoice_number', type: 'integer', uiSchema: { title: 'Номер инвойса' } }),
    ];

    expect(getConfigurableSearchFields({ getFields: () => fields })).toEqual([
      { key: 'invoice_number', title: 'Номер инвойса' },
    ]);
  });
});

describe('collection search input draft', () => {
  function fixture() {
    const flowEngine = new FlowEngine();
    const model = new CollectionSearchActionModel({ uid: 'search', flowEngine });
    const resource = new MultiRecordResource(model.context);
    model.context.defineProperty('blockModel', { value: { resource } });
    return { model, resource };
  }

  it('captures a normalized search term even before its input is mounted', () => {
    const { model, resource } = fixture();
    resource.addRequestParameter('searchTerm', '  Инвойс   42  ');
    expect(model.getTemplateSearch()).toBe('Инвойс 42');
    model.searchInput = 'ab';
    expect(model.getTemplateSearch()).toBe('ab');
  });

  it('prepares the resource and restores the displayed text before mounting the input', () => {
    const { model, resource } = fixture();
    expect(model.prepareTemplateSearch('  Инвойс   42  ')).toBe(true);
    expect(model.searchInput).toBe('  Инвойс   42  ');
    expect(resource.getRequestParameter('searchTerm')).toBe('Инвойс 42');

    expect(model.prepareTemplateSearch('')).toBe(false);
    expect(model.getTemplateSearch()).toBe('');
    expect(resource.getRequestParameter('searchTerm')).toBeNull();
  });

  it('updates a mounted search input and replaces the draft when a template is applied', () => {
    const { model, resource } = fixture();
    render(createElement(App, null, model.render()));
    const input = screen.getByRole('textbox', { name: 'Поиск по текущей коллекции' });
    fireEvent.change(input, { target: { value: 'С' } });
    act(() => {
      model.prepareTemplateSearch('Поставка 42');
    });

    expect(input).toHaveValue('Поставка 42');
    expect(resource.getRequestParameter('searchTerm')).toBe('Поставка 42');
  });
});
