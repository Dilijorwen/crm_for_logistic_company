import { describe, expect, it } from 'vitest';
import { boundaryViolation, importCycles, importsOf, moduleImports } from './architecture/imports';

const root = '/project/plugin-example/src/';

describe('architecture rule regression', () => {
  it('reads static, type-only, dynamic, CommonJS and re-export imports without matching comments', () => {
    expect(
      importsOf(`
      // import ignored from 'comment';
      const text = "import ignored from 'string'";
      import type { Value } from './types';
      export { value } from './public';
      import './side-effect';
      const dynamic = import('./lazy');
      const common = require('./common');
      import old = require('./legacy');
      type Value = import('./type-query').Value;
    `),
    ).toEqual(['./types', './public', './side-effect', './lazy', './common', './legacy', './type-query']);
  });

  it('checks type-only and lazy edges for layer violations without treating them as initialization cycles', () => {
    const imports = moduleImports(`
      import type { A } from './a';
      import { type B } from './b';
      export type * from './c';
      export { type D } from './d';
      import Main, { type E } from './main';
      import './side-effect';
      export { type F, run } from './run';
      const other = require('./other');
      const lazy = () => require('./lazy');
      const pending = import('./async');
    `);
    expect(imports).toHaveLength(10);
    expect(imports.filter(({ eager }) => eager).map(({ dependency }) => dependency)).toEqual([
      './main',
      './side-effect',
      './run',
      './other',
    ]);
  });

  it('includes immediate calls and side-effect imports but skips deferred functions', () => {
    const imports = moduleImports(`
      import {} from './initialize';
      export {} from './register';
      (function () { require('./immediate'); })();
      (() => require('./arrow'))();
      const lazy = () => (() => require('./nested'))();
      run(() => require('./callback'));
    `);
    expect(imports.filter(({ eager }) => eager).map(({ dependency }) => dependency)).toEqual([
      './initialize',
      './register',
      './immediate',
      './arrow',
    ]);
  });

  it('requires public package entry points between plugins', () => {
    const from = root + 'server/interfaces/Api.ts';
    const target = '/project/plugin-another/src/server/index.ts';
    expect(boundaryViolation(from, target, '@log-company/plugin-another')).toBeUndefined();
    expect(boundaryViolation(from, target, '@log-company/plugin-another/server')).toBeUndefined();
    expect(boundaryViolation(from, target, '@log-company/plugin-another/src/server')).toBeTruthy();
    expect(boundaryViolation(from, target, '../../../../plugin-another/src/server')).toBeTruthy();
  });

  it('reports the cycle path and allows shared descendants', () => {
    const graph = new Map([
      ['page', ['table', 'shared']],
      ['table', ['header', 'shared']],
      ['header', ['shared']],
      ['shared', []],
    ]);
    expect(importCycles(graph)).toEqual([]);
    graph.set('header', ['table']);
    expect(importCycles(graph)).toEqual([['table', 'header', 'table']]);
  });

  it.each([
    ['client/features/edit/ui/Form.tsx', 'client/features/edit/index.ts', '..'],
    ['server/application/Save.ts', 'shared/contracts.ts', '@another/plugin'],
    ['client/features/edit/ui/Form.tsx', 'client/widgets/table/index.ts', '../table'],
    ['client/features/edit/model.ts', 'client/features/delete/index.ts', '../delete'],
    ['client/widgets/table/ui/Table.tsx', 'client/entities/order/model/types.ts', '../types'],
    ['client/shared/lib/index.ts', 'server/domain/order.ts', '../server'],
    ['server/application/Create.ts', 'client/entities/order/index.ts', '../client'],
    ['server/domain/Order.ts', 'server/collections/orders.ts', '../collections'],
    ['server/application/Create.ts', 'server/infrastructure/Repository.ts', '../repository'],
    ['server/application/Create.ts', 'sequelize', 'sequelize'],
    ['server/domain/Order.ts', 'react', 'react'],
    ['shared/contracts.ts', 'server/application/Create.ts', '../server'],
    ['client-v2/widgets/table/index.ts', '@nocobase/client', '@nocobase/client'],
  ])('rejects forbidden dependency from %s to %s', (from, to, dependency) => {
    expect(
      boundaryViolation(root + from, to.includes('/') && !to.startsWith('@') ? root + to : to, dependency),
    ).toBeTruthy();
  });

  it.each([
    ['client/app/plugin.ts', 'client/widgets/table/index.ts'],
    ['client/widgets/table/ui/Table.tsx', 'client/entities/order/index.ts'],
    ['client/entities/order/model/order.ts', 'client/entities/order/api/orders.ts'],
    ['server/application/Create.ts', 'server/domain/Order.ts'],
    ['server/domain/Order.ts', 'shared/contracts.ts'],
    ['server/interfaces/http/Controller.ts', 'server/application/Create.ts'],
  ])('allows dependency from %s to %s', (from, to) => {
    expect(boundaryViolation(root + from, root + to, './dependency')).toBeUndefined();
  });
});
