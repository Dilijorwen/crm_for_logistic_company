/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { APIClient } from '@nocobase/client';
import { describe, expect, it, vi } from 'vitest';
import { DocumentsCatalogApi } from '../DocumentsCatalogApi';
import { ProcessDocumentsApi } from '../ProcessDocumentsApi';

describe('Documents catalog', () => {
  it('запрашивает только объекты файлового менеджера и сохраняет контекст компании и машины', async () => {
    const row = { id: '42', title: 'Поставка №1042' };
    const request = vi.fn().mockResolvedValue({ data: { data: [row], meta: { total: 26 } } });
    const api = new DocumentsCatalogApi({ request } as unknown as APIClient);
    const queries = [
      { kind: 'companies' },
      { kind: 'runs', companyId: '10' },
      { kind: 'shipments', companyId: '10', runId: '87' },
      { kind: 'shipments', companyId: '11', runId: '87' },
      { kind: 'shipments', companyId: '10' },
      { kind: 'shipments', runId: '88' },
      { kind: 'contracts', companyId: '10', active: false },
      { kind: 'contractAttachments', companyId: '10', contractId: '17' },
    ] as const;
    for (const query of queries) {
      await expect(api.list(query, 2)).resolves.toEqual({ rows: [row], total: 26 });
      expect(request).toHaveBeenLastCalledWith({
        url: 'processDocuments:catalogList',
        method: 'post',
        data: { ...query, page: 2 },
      });
    }
  });

  it('сохраняет номер машины в дереве машин и передаёт принадлежность при открытии вложения', async () => {
    const folders = [
      {
        id: '2026',
        title: '2026',
        children: [{ id: '2026-11', title: 'Ноябрь', items: [{ id: '87', title: 'ТС №87 - А123ВС' }] }],
      },
    ];
    const blob = new Blob(['файл']);
    const request = vi.fn().mockResolvedValueOnce({ data: { folders } }).mockResolvedValue({ data: blob });
    const api = new DocumentsCatalogApi({ request } as unknown as APIClient);
    const signal = new AbortController().signal;
    await expect(api.folders('runs', '20')).resolves.toEqual(folders);
    expect(request).toHaveBeenLastCalledWith({
      url: 'processDocuments:catalogRunFolders',
      method: 'post',
      data: { companyId: '20' },
    });
    const owner = { companyId: '20', contractId: '15' };
    await expect(api.openCatalogAttachment(owner, '90', signal)).resolves.toBe(blob);
    expect(request).toHaveBeenLastCalledWith({
      url: 'processDocuments:openCatalogAttachment',
      method: 'post',
      data: { ...owner, attachmentId: '90' },
      responseType: 'blob',
      signal,
    });
  });

  it('показывает вложения доступной карточки без права на общий список файлов', async () => {
    const list = vi.fn().mockRejectedValue(new Error('No permissions'));
    const dates = { createdAt: '2026-03-16', updatedAt: '2026-05-01' };
    const file = {
      id: '52',
      title: 'ДС',
      extname: '.pdf',
      size: 12,
      ...dates,
      createdBy: { nickname: 'Автор', username: 'creator' },
      updatedBy: { username: 'editor' },
    };
    const get = vi.fn().mockResolvedValue({
      data: { data: { id: '10', documents: [file] } },
    });
    const resource = vi.fn((name: string) => (name === 'permit_documents' ? { get } : { list }));
    const request = vi.fn().mockResolvedValue({ data: { canRead: true, canWrite: false, canDelete: false } });
    const api = new DocumentsCatalogApi({ resource, request } as unknown as APIClient);
    const result = await api.list({ kind: 'attachments', permitId: '10' }, 1);
    expect(result).toMatchObject({
      rows: [
        {
          id: '52',
          attachmentOwnerId: '10',
          title: 'ДС.pdf',
          file_size: 12,
          ...dates,
          author: 'Автор',
          updatedByName: 'editor',
        },
      ],
      total: 1,
      incomplete: false,
    });
    expect(get).toHaveBeenCalledWith(
      expect.objectContaining({
        filterByTk: '10',
        appends: expect.arrayContaining(['documents', 'documents.createdBy.nickname', 'documents.updatedBy.username']),
      }),
    );
    expect(list).not.toHaveBeenCalled();
  });

  it('сохраняет обе даты и обоих авторов при объединении разрешительных документов', async () => {
    const file = {
      id: '5',
      title: 'ДС.pdf',
      author: 'Автор',
      updatedByName: 'Редактор',
      createdAt: '2026-02-01',
      updatedAt: '2026-02-03',
    };
    const request = vi.fn().mockResolvedValue({ data: { files: [file] } });
    const api = new DocumentsCatalogApi({ request } as unknown as APIClient);
    const { rows } = await api.listPermitAttachments('12', ['10', '11']);
    expect(rows).toEqual([{ ...file, attachmentOwnerId: '10' }]);
  });

  it('учитывает запрет в каталоге и показывает частичный результат при доступной пустой папке', async () => {
    const request = vi.fn(async ({ data }) => {
      if (data.permitId !== '10') throw new Error('Нет доступа');
      return { data: { files: [] } };
    });
    const api = new DocumentsCatalogApi({ request } as unknown as APIClient);
    await expect(api.listPermitAttachments('20', ['11'])).rejects.toThrow('Нет доступа');
    await expect(api.listPermitAttachments('20', ['10', '11'])).resolves.toEqual({
      rows: [],
      total: 0,
      incomplete: true,
    });
  });

  it('объединяет файлы связанных карточек один раз и сохраняет владельца для открытия', async () => {
    const shared = { id: '90', title: 'Акт.pdf' };
    const request = vi.fn(async ({ data }) => ({
      data: { data: { files: data.permitId === '10' ? [shared] : [shared, { id: '91', title: 'Сертификат.pdf' }] } },
    }));
    const api = new DocumentsCatalogApi({ request } as unknown as APIClient);
    await expect(api.listPermitAttachments('20', ['10', '11'])).resolves.toMatchObject({
      rows: [
        { id: '90', attachmentOwnerId: '10' },
        { id: '91', attachmentOwnerId: '11' },
      ],
      total: 2,
      incomplete: false,
    });
    expect(request).toHaveBeenCalledTimes(2);
    expect(request).toHaveBeenCalledWith({
      url: 'processDocuments:permitCatalogFiles',
      method: 'post',
      data: { companyId: '20', permitId: '11' },
    });
  });

  it('получает дерево и файл из раздела компании без чтения карточек и общего реестра вложений', async () => {
    const folders = [{ id: 'valid', title: 'Действителен', children: [{ id: '5', title: '5', attachments: ['10'] }] }];
    const blob = new Blob(['документ']);
    const request = vi
      .fn()
      .mockResolvedValueOnce({ data: { data: { folders } } })
      .mockResolvedValueOnce({ data: blob });
    const api = new DocumentsCatalogApi({ request } as unknown as APIClient);
    const signal = new AbortController().signal;
    await expect(api.folders('permits', '20')).resolves.toEqual(folders);
    await expect(api.openPermitCatalogFile('20', '10', '52', signal)).resolves.toBe(blob);
    expect(request.mock.calls.map(([config]) => config)).toEqual([
      { url: 'processDocuments:permitCatalogFolders', method: 'post', data: { companyId: '20' } },
      {
        url: 'processDocuments:openPermitCatalogFile',
        method: 'post',
        data: { companyId: '20', permitId: '10', attachmentId: '52' },
        responseType: 'blob',
        signal,
      },
    ]);
  });

  it('сообщает об ошибке сервера, когда получена страница без общего количества', async () => {
    const request = vi.fn().mockResolvedValue({ data: { data: [], meta: {} } });
    const api = new DocumentsCatalogApi({ request } as unknown as APIClient);
    await expect(api.list({ kind: 'companies' }, 1)).rejects.toThrow('некорректный список');
  });

  it('sends the run and company IDs with a directory upload', async () => {
    const request = vi.fn().mockResolvedValue({});
    const file = new File(['test'], 'СМР.pdf');
    Object.defineProperty(file, 'webkitRelativePath', { value: 'Декларантам/СМР.pdf' });
    await new ProcessDocumentsApi({ request }).upload({ companyId: '10', runId: '87' }, null, [file]);
    const { data } = request.mock.calls[0][0];
    expect(data.get('companyId')).toBe('10');
    expect(data.get('runId')).toBe('87');
    expect(JSON.parse(data.get('filePaths'))).toEqual(['Декларантам/СМР.pdf']);
  });
});
