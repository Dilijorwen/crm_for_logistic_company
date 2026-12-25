/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { describe, expect, it, vi } from 'vitest';
import { ProcessDocumentsApi } from '../ProcessDocumentsApi';

const listing = {
  breadcrumbs: [],
  folders: [{ id: 'folder', title: 'Документы' }],
  files: [],
  permissions: { canWrite: true, canDelete: false },
};

describe('ProcessDocumentsApi contract', () => {
  it('разбивает 1001 файл на два запроса и использует одну папку с ID от сервера', async () => {
    const request = vi.fn().mockResolvedValue({ data: { id: '17', title: 'Документы (2)' } });
    const api = new ProcessDocumentsApi({ request });
    const file = new File(['ok'], 'a.txt');
    await api.uploadSelected(
      { shipmentId: '1' },
      null,
      Array.from({ length: 1001 }, (_, i) => ({ file, name: 'Документы/' + i + '.txt' })),
    );
    expect(request).toHaveBeenCalledTimes(3);
    expect(request.mock.calls[0][0].url).toContain('createFolder');
    const batches = request.mock.calls.slice(1).map(([item]) => item.data as FormData);
    expect(batches.map((batch) => batch.get('folderId'))).toEqual(['17', '17']);
    expect(batches.map((batch) => batch.getAll('files').length)).toEqual([1000, 1]);
  });
  it.each([listing, { data: listing }, { data: { data: listing } }])(
    'decodes the server envelope',
    async (response) => {
      const request = vi.fn().mockResolvedValue(response);
      const api = new ProcessDocumentsApi({ request });
      expect(await api.list({ shipmentId: '42' }, null)).toEqual(listing);
      expect(request).toHaveBeenCalledWith({
        url: 'processDocuments:list',
        method: 'post',
        data: { shipmentId: '42', folderId: null },
      });
    },
  );

  it.each([{}, { ...listing, files: [{}] }, { ...listing, permissions: { canWrite: 'yes' } }])(
    'rejects invalid responses',
    async (response) => {
      const api = new ProcessDocumentsApi({ request: vi.fn().mockResolvedValue(response) });
      await expect(api.list({ shipmentId: '42' }, null)).rejects.toThrow('некорректный список');
    },
  );

  it.each([403, 404, 503])('preserves HTTP failure %s for the UI', async (status) => {
    const error = { response: { status } };
    const api = new ProcessDocumentsApi({ request: vi.fn().mockRejectedValue(error) });
    await expect(api.list({ shipmentId: '42' }, null)).rejects.toBe(error);
  });

  it('reads the search cursor from the response metadata', async () => {
    const rows = [{ id: '90', title: 'Устав.pdf', nodes: [], folders: [], target: { kind: 'scoped' } }];
    const api = new ProcessDocumentsApi({
      request: vi.fn().mockResolvedValue({ data: { data: rows, meta: { next: 'scoped:90' } } }),
    });
    await expect(api.search({ query: 'устав', path: [] })).resolves.toEqual({ rows, next: 'scoped:90' });
  });

  it('accepts a search response without matches', async () => {
    const api = new ProcessDocumentsApi({
      request: vi.fn().mockResolvedValue({ data: { data: [], meta: {} } }),
    });
    await expect(api.search({ query: 'устав', path: [] })).resolves.toEqual({ rows: [] });
  });

  it('reads the folder pattern preview and sends the expected path and rules when saving', async () => {
    const preview = {
      key: 'key',
      ownerLabel: 'во всех компаниях',
      path: ['Архив'],
      matches: ['Нептун / Архив'],
      matchCount: 1,
      rules: [],
      constraints: [],
    };
    const request = vi.fn().mockResolvedValue({ data: { data: preview } });
    const api = new ProcessDocumentsApi({ request });
    expect(await api.folderPatternAccess('42')).toEqual(preview);
    await api.setFolderPatternAccess('42', preview.key, [], [], { grants: null, expectedGrants: null });
    expect(request).toHaveBeenLastCalledWith({
      method: 'post',
      url: 'processDocuments:setFolderPatternAccess',
      data: { folderId: '42', key: 'key', rules: [], expectedRules: [], local: { grants: null, expectedGrants: null } },
    });
    request.mockResolvedValue({ data: { data: { ...preview, matches: 'Нептун' } } });
    await expect(api.folderPatternAccess('42')).rejects.toThrow('правило папок');
  });

  it('отправляет изменения разных разделов и папок одним запросом', async () => {
    const request = vi.fn().mockResolvedValue({});
    const api = new ProcessDocumentsApi({ request });
    const changes = [
      { kind: 'section' as const, section: 'ved' as const, rules: [], expectedRules: [] },
      { kind: 'folder' as const, folderId: '7', grants: null, expectedGrants: null },
    ];
    await api.saveAccessChanges(changes);
    expect(request).toHaveBeenCalledOnce();
    expect(request).toHaveBeenCalledWith({
      url: 'processDocuments:saveAccessChanges',
      method: 'post',
      data: { changes },
    });
  });

  it('получает журнал единым запросом и отличает ошибку формата от пустого журнала', async () => {
    const journal = { companies: [{ id: '5', title: 'Нептун' }], sections: [], patterns: [], folders: [] };
    const request = vi
      .fn()
      .mockResolvedValueOnce({ data: { data: journal } })
      .mockResolvedValueOnce({ data: { ...journal, patterns: [{}] } });
    const api = new ProcessDocumentsApi({ request });
    expect(await api.accessJournal()).toStrictEqual(journal);
    expect(request).toHaveBeenCalledWith({ method: 'post', url: 'processDocuments:accessJournal', data: {} });
    await expect(api.accessJournal()).rejects.toThrow('некорректный журнал правил');
  });

  it('сохраняет связи ВЭД, ограничения процесса и прежние правила при чтении журнала', async () => {
    const rule = { kind: 'role', subject: 'manager', rights: { read: true, download: false } };
    const ved = {
      rows: [
        {
          processNumber: 87,
          runId: '12',
          runTitle: 'ТС №12',
          shipmentId: '34',
          shipmentTitle: 'ДТ №34',
          companyId: '5',
        },
        {
          processNumber: null,
          runId: null,
          runTitle: null,
          shipmentId: '35',
          shipmentTitle: 'ДТ №35',
          companyId: null,
        },
      ],
      rules: [{ target: 'process:87', rules: [rule] }],
      legacyAllFiles: [{ companyId: null, rules: [rule] }],
    };
    const journal = { companies: [], sections: [], patterns: [], folders: [], ved };
    const request = vi.fn().mockResolvedValue({ data: { data: journal } });
    await expect(new ProcessDocumentsApi({ request }).accessJournal()).resolves.toStrictEqual(journal);
  });

  it.each([
    { rows: [{ processNumber: '87' }] },
    { rules: [{ target: 'unknown:12', rules: [] }] },
    { rules: [{ target: 'runs', rules: [{ kind: 'role', subject: 'manager', rights: { read: 'yes' } }] }] },
    { legacyAllFiles: [{ companyId: null, rules: null }] },
  ])('отклоняет журнал при нарушении формата ВЭД %j', async (invalid) => {
    const ved = { rows: [], rules: [], legacyAllFiles: [], ...invalid };
    const request = vi.fn().mockResolvedValue({ companies: [], sections: [], patterns: [], folders: [], ved });
    await expect(new ProcessDocumentsApi({ request }).accessJournal()).rejects.toThrow('некорректный журнал правил');
  });

  it('читает ограничения ВЭД раздела и отклоняет неполные связи', async () => {
    const ved = {
      links: [{ processNumber: 87, runId: '12', shipmentId: '34' }],
      rules: [{ target: 'shipment:34', rules: [{ kind: 'user', subject: '7', rights: { write: false } }] }],
    };
    const data = { rules: [], inherited: [], ved };
    const request = vi
      .fn()
      .mockResolvedValueOnce({ data })
      .mockResolvedValueOnce({ data: { ...data, ved: { ...ved, links: [{ processNumber: 87 }] } } });
    const api = new ProcessDocumentsApi({ request });
    await expect(api.sectionAccess('ved')).resolves.toStrictEqual(data);
    await expect(api.sectionAccess('ved')).rejects.toThrow('некорректные правила ВЭД');
  });

  it('загружает вместе с разделом действующие права всех файлов', async () => {
    const data = {
      rules: [],
      inherited: [],
      allFiles: { common: [{ kind: 'role', subject: 'manager', rights: { read: true } }], local: [] },
    };
    const request = vi
      .fn()
      .mockResolvedValueOnce({ data })
      .mockResolvedValueOnce({ data: { ...data, allFiles: {} } });
    const api = new ProcessDocumentsApi({ request });
    await expect(api.sectionAccess('contracts', '5')).resolves.toEqual(data);
    await expect(api.sectionAccess('contracts', '5')).rejects.toThrow('правила всех файлов');
  });

  it('uploads the folder hierarchy to the draft scope', async () => {
    const request = vi.fn().mockResolvedValue({});
    const api = new ProcessDocumentsApi({ request });
    const file = new File(['content'], 'договор.txt', { type: 'text/plain' });
    Object.defineProperty(file, 'webkitRelativePath', { value: 'Поставка/договор.txt' });
    await api.upload({ draftToken: 'draft-token' }, 'folder', [file]);
    const data = request.mock.calls[0][0].data as FormData;
    expect(data.get('draftToken')).toBe('draft-token');
    expect(data.get('shipmentId')).toBeNull();
    expect(data.get('folderId')).toBe('folder');
    expect((data.get('files') as File).name).toBe('upload');
    expect(JSON.parse(String(data.get('filePaths')))).toEqual(['Поставка/договор.txt']);
    expect(request.mock.calls[0][0].url).toBe('processDocuments:uploadFiles');
  });

  it('sends no upload for an empty selection and preserves a zero identifier', async () => {
    const request = vi.fn().mockResolvedValue({});
    const api = new ProcessDocumentsApi({ request });
    await api.upload({ shipmentId: 0 }, 0, []);
    expect(request).not.toHaveBeenCalled();
    await api.upload({ shipmentId: 0 }, 0, [new File(['data'], 'file.txt')]);
    const data = request.mock.calls[0][0].data as FormData;
    expect(data.get('shipmentId')).toBe('0');
    expect(data.get('folderId')).toBe('0');
  });

  it('uses the same scope for delete summary and destructive actions', async () => {
    const request = vi.fn().mockResolvedValue({ data: { folders: 2, files: 3 } });
    const api = new ProcessDocumentsApi({ request });
    expect(await api.folderDeleteSummary('folder', 'draft')).toEqual({ folders: 2, files: 3 });
    await api.deleteFolder('folder', 'draft');
    await api.deleteFile('file', 'draft');
    expect(request.mock.calls.map(([config]) => config)).toEqual([
      {
        url: 'processDocuments:folderDeleteSummary',
        method: 'post',
        data: { folderId: 'folder', draftToken: 'draft' },
      },
      { url: 'processDocuments:deleteFolder', method: 'post', data: { folderId: 'folder', draftToken: 'draft' } },
      { url: 'processDocuments:deleteFile', method: 'post', data: { documentId: 'file', draftToken: 'draft' } },
    ]);
  });

  it.each([-1, 1.5, '2', null])('rejects invalid delete counts: %s', async (files) => {
    const api = new ProcessDocumentsApi({ request: vi.fn().mockResolvedValue({ files, folders: 0 }) });
    await expect(api.folderDeleteSummary('folder')).rejects.toThrow('некорректное содержимое');
  });

  it('не заменяет некорректную версию удалением без проверки', async () => {
    const invalid = 'A'.repeat(64);
    const request = vi.fn().mockResolvedValue({ data: { folders: 0, files: 1, deletionVersion: invalid } });
    const api = new ProcessDocumentsApi({ request });
    await expect(api.folderDeleteSummary('12')).rejects.toThrow('Откройте форму заново');
    await expect(api.deleteFile('13', undefined, invalid)).rejects.toThrow('Откройте форму заново');
    await expect(api.deleteFolder('12', undefined, invalid)).rejects.toThrow('Откройте форму заново');
    expect(request).toHaveBeenCalledTimes(1);
  });
});
