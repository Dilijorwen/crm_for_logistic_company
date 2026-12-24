/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { describe, expect, it } from 'vitest';
import { FORM_DOCUMENT_REMOVALS_HEADER } from '../../../../../contracts/processDocuments';
import { draftFolderContents, draftSummary, prepareFormRemoval, targetsRemovedFolder } from '../formDocumentDraft';

const deletionVersion = 'a'.repeat(64);

describe('Файлы черновика в дереве', () => {
  const branch = {
    token: 'nested',
    folderId: 7,
    ancestors: ['folder:2', 'folder:7'],
    files: [
      { id: '1', name: 'Инвойс.pdf', size: 1200 },
      { id: '2', name: '2026/Акт.pdf', size: 62 },
    ],
  };
  const root = {
    token: 'root',
    ancestors: [],
    files: [{ id: '3', name: 'А/Б/2026/Скан.pdf', size: 42 }],
    emptyFolders: ['А/Б/Письма'],
  };
  it('сопоставляет папку с адресными загрузками, путями и пустыми подпапками, не затрагивая соседние ветки', () => {
    const removal = { key: 'folder:8', ancestors: branch.ancestors, folderPath: ['А', 'Б', '2026'] };
    expect(targetsRemovedFolder({ key: 'folder:2', ancestors: [] }, branch)).toBe(true);
    expect(targetsRemovedFolder(removal, branch)).toBe(true);
    expect(targetsRemovedFolder(removal, root)).toBe(true);
    expect(targetsRemovedFolder({ ...removal, folderPath: ['А', 'Б', 'Письма'] }, root)).toBe(true);
    expect(targetsRemovedFolder({ ...removal, folderPath: ['А', 'Б', '202'] }, root)).toBe(false);
    expect(targetsRemovedFolder({ ...removal, ancestors: ['folder:3', 'folder:9'] }, branch)).toBe(false);
    expect(targetsRemovedFolder({ ...removal, key: 'file:8' }, root)).toBe(false);
  });
  it('показывает файл в его папке и объединяет вложения разных загрузок по пути', () => {
    const staged = [branch, root];
    expect(draftFolderContents(staged, [], [], false).files).toEqual([]);
    const folder = draftFolderContents(staged, branch.ancestors, ['А', 'Б'], false);
    expect(folder.files.map(({ title }) => title)).toEqual(['Инвойс.pdf']);
    expect(folder.folders.get('2026')).toMatchObject({ drafts: 2, file_size: 104 });
    expect(folder.folders.get('Письма')).toMatchObject({ drafts: 1, file_size: 0 });
    expect(
      draftFolderContents(staged, branch.ancestors, ['А', 'Б', '2026'], false).files.map(({ title }) => title),
    ).toEqual(['Акт.pdf', 'Скан.pdf']);
    expect(draftFolderContents([branch], ['folder:3', 'folder:8'], ['В', 'Б'], false).files).toEqual([]);
  });
  it('учитывает пустые каталоги отдельно от файлов и корректно показывает отложенное удаление', () => {
    expect(draftSummary([branch, root], [{ key: 'folder:8', ancestors: [] }])).toBe(
      'добавятся 3 файла и 1 папка, удалится 1 папка',
    );
    expect(draftSummary([], [])).toBe('');
  });
});

describe('Отложенное удаление документов', () => {
  it.each([undefined, '', 'b'.repeat(63), 'C'.repeat(64), '1'.repeat(65), 'd'.repeat(64) + ',file:2'])(
    'требует полную версию файла или папки, получено %s',
    (version) => {
      for (const key of ['file:1', 'folder:2']) {
        expect(() =>
          prepareFormRemoval('shipments', '10', [], { key, deletionVersion: version, ancestors: [] }),
        ).toThrow('Откройте форму заново');
      }
    },
  );

  it('оставляет независимые ветки и удаляет из запроса всех потомков выбранной папки', () => {
    const previous = [
      { key: 'file:1', deletionVersion, ancestors: ['folder:8', 'folder:9'] },
      { key: 'folder:9', deletionVersion, ancestors: ['folder:8'] },
      { key: 'file:7', deletionVersion, ancestors: ['folder:80'] },
    ];
    const parent = { key: 'folder:8', deletionVersion, ancestors: [] };
    const result = prepareFormRemoval('our_companies', '10', previous, parent);
    expect(result.header).toBe('our_companies,10,file:7:' + deletionVersion + ',folder:8:' + deletionVersion);
    expect(result.removals).toEqual([previous[2], parent]);
    expect(() => prepareFormRemoval('our_companies', '10', result.removals, previous[0])).toThrow('Родительская');
  });

  it('ограничивает всю строку заголовка 8 КиБ и оставляет предыдущий набор при переполнении', () => {
    const file = (id: number) => ({ key: 'file:' + id, deletionVersion, ancestors: [] });
    const previous = Array.from({ length: 109 }, (_, index) => file(100 + index));
    const next = prepareFormRemoval('shipments', '10', previous, file(100_000_000_000));
    expect((FORM_DOCUMENT_REMOVALS_HEADER + ': ' + next.header + '\r\n').length).toBe(8192);
    expect(() => prepareFormRemoval('shipments', '10', previous, file(1_000_000_000_000))).toThrow('Сохраните форму');
    expect(previous).toHaveLength(109);
  });
});
