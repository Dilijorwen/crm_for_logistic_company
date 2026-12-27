/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Context } from '@nocobase/actions';
import { createMockServer } from '@nocobase/test';
import type { SyncSourceModel } from '../models/sync-source';
import type { PluginUserDataSyncServer } from '../plugin';
import { SyncSource } from '../sync-source';
import type { UserData } from '../user-data-resource-manager';
import { MockUsersResource } from './mock-resource';

class EmployeeDirectory extends SyncSource {
  async pull(): Promise<UserData[]> {
    return [
      { dataType: 'user', sourceName: this.instance.name, records: [{ uid: 'owner', isDeleted: true }] },
      { dataType: 'user', sourceName: this.instance.name, records: [{ uid: 'other', nickname: 'Updated' }] },
    ];
  }
}

it('records a partial failure, continues the batch and permits a retry after the owner is reassigned', async () => {
  const app = await createMockServer({ plugins: ['field-sort', 'user-data-sync'] });
  try {
    const { resourceManager, syncService } = app.pm.get('user-data-sync') as PluginUserDataSyncServer;
    const users = new MockUsersResource(app.db, app.logger);
    resourceManager.registerResource(users);
    const instance = (await app.db.getRepository('userDataSyncSources').create({
      values: { name: 'directory', sourceType: 'test' },
    })) as SyncSourceModel;
    const ctx: Context = Object.create(app.context);
    ctx.log = app.logger;
    const source = new EmployeeDirectory({ sourceInstance: instance, options: {}, ctx });
    await resourceManager.updateOrCreate({
      sourceName: instance.name,
      dataType: 'user',
      records: [{ uid: 'owner' }],
    });
    const update = vi.spyOn(users, 'update').mockRejectedValueOnce(new Error('Transfer group ownership first'));
    const task = await source.newTask();
    await source.beginTask(task.id);
    await syncService.runSync(source, task, ctx);
    await task.reload();
    expect(task.status).toBe('failed');
    expect(task.message).toContain('1');
    expect(task.message).not.toContain('Transfer group ownership first');
    expect(users.data).toContainEqual({ uid: 'other', nickname: 'Updated' });

    const retry = await source.retryTask(task.id);
    await syncService.runSync(source, retry, ctx);
    await task.reload();
    expect(task.status).toBe('success');
    expect(task.message).toBeFalsy();
    expect(update).toHaveBeenCalledTimes(3);
  } finally {
    await app.destroy();
  }
});
