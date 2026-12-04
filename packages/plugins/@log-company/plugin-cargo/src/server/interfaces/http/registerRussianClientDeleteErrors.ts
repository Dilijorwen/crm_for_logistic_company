/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Application } from '@nocobase/server';
import { ForeignKeyConstraintError } from 'sequelize';
import russianClients from '../../collections/russianClients';

export function registerRussianClientDeleteErrors(app: Pick<Application, 'resourceManager'>): void {
  app.resourceManager.use(
    async (context, next) => {
      if (context.action?.resourceName !== russianClients.name || context.action?.actionName !== 'destroy') {
        return next();
      }

      try {
        await next();
      } catch (error) {
        const restricted = error instanceof Error && error.message === 'RESTRICT';
        const foreignKeyConflict = error instanceof ForeignKeyConstraintError && error.table === russianClients.name;
        if (!restricted && !foreignKeyConflict) throw error;

        context.throw(
          409,
          'Как минимум один из выбранных клиентов используется в других записях. ' +
            'Проверьте заказы карго и другие связи, переназначьте клиента и повторите удаление.',
        );
      }
    },
    { tag: 'log-company.cargo.russian-client-delete-errors', after: 'acl' },
  );
}
