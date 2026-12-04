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
  it('uses existing company and run links to open the same shipment from multiple runs', async () => {
    const list = vi
      .fn()
      .mockResolvedValue({ data: { data: [{ id: '42', shipment_number: 1042 }], meta: { count: 1 } } });
    const resource = vi.fn().mockReturnValue({ list });
    const api = new DocumentsCatalogApi({ resource } as unknown as APIClient);

    const first = await api.list({ kind: 'shipments', companyId: '10', runId: '87' }, 1);
    const second = await api.list({ kind: 'shipments', companyId: '10', runId: '88' }, 1);

    expect(resource).toHaveBeenCalledWith('shipments', undefined);
    expect(list).toHaveBeenNthCalledWith(1, expect.objectContaining({ filter: { company_id: '10', 'runs.id': '87' } }));
    expect(list).toHaveBeenNthCalledWith(2, expect.objectContaining({ filter: { company_id: '10', 'runs.id': '88' } }));
    expect(first.rows[0]).toEqual({ id: '42', title: 'Поставка №1042' });
    expect(second.rows[0]).toEqual(first.rows[0]);
  });

  it('lists the same run in both companies and restricts its shipments to the current company', async () => {
    const list = vi.fn(async ({ filter }) => ({
      data: {
        data:
          'shipments.company_id' in filter
            ? [{ id: '99', run_number: 99 }]
            : filter.company_id === '10'
              ? [{ id: '101', shipment_number: 101 }]
              : filter.company_id === '11'
                ? [{ id: '100', shipment_number: 100 }]
                : [],
      },
    }));
    const api = new DocumentsCatalogApi({ resource: () => ({ list }) } as unknown as APIClient);

    for (const [companyId, shipmentId] of [
      ['10', '101'],
      ['11', '100'],
    ]) {
      const run = await api.list({ kind: 'runs', companyId }, 1);
      expect(run.rows.map(({ id }) => id)).toEqual(['99']);
      const shipments = await api.list({ kind: 'shipments', companyId, runId: '99' }, 1);
      expect(shipments.rows.map(({ id }) => id)).toEqual([shipmentId]);
    }
    await api.list({ kind: 'shipments', runId: '99' }, 1);

    expect(list.mock.calls.map(([params]) => params.filter)).toEqual([
      { 'shipments.company_id': '10' },
      { company_id: '10', 'runs.id': '99' },
      { 'shipments.company_id': '11' },
      { company_id: '11', 'runs.id': '99' },
      { 'runs.id': '99' },
    ]);
  });

  it('показывает вложения доступной карточки без права на общий список файлов', async () => {
    const list = vi.fn().mockRejectedValue(new Error('No permissions'));
    const get = vi.fn().mockResolvedValue({
      data: { data: { id: '10', documents: [{ id: '52', title: 'ДС', extname: '.pdf', size: 12 }] } },
    });
    const resource = vi.fn((name: string) => (name === 'permit_documents' ? { get } : { list }));
    const request = vi.fn().mockResolvedValue({ data: { canRead: true, canWrite: false, canDelete: false } });
    const api = new DocumentsCatalogApi({ resource, request } as unknown as APIClient);
    const result = await api.list({ kind: 'attachments', permitId: '10' }, 1);
    expect(result).toMatchObject({
      rows: [{ id: '52', attachmentOwnerId: '10', title: 'ДС.pdf', file_size: 12 }],
      total: 1,
      incomplete: false,
    });
    expect(get).toHaveBeenCalledWith(
      expect.objectContaining({ filterByTk: '10', appends: expect.arrayContaining(['documents']) }),
    );
    expect(list).not.toHaveBeenCalled();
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

  it('uses only the selected company attachment association', async () => {
    const list = vi.fn().mockResolvedValue({ data: { data: [], meta: { count: 0 } } });
    const resource = vi.fn().mockReturnValue({ list });
    await new DocumentsCatalogApi({ resource } as unknown as APIClient).list(
      { kind: 'companyAttachments', companyId: '11' },
      1,
    );
    expect(resource).toHaveBeenLastCalledWith('our_companies.documents', '11');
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
