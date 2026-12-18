/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { describe, expect, it } from 'vitest';
import {
  MAX_DOCUMENT_UPLOAD_ENTRIES,
  MAX_DOCUMENT_UPLOAD_PATH_SEGMENTS,
} from '../../../../../contracts/processDocuments';
import { previewUpload } from '../uploadSelection';

describe('Предпросмотр загрузки папки', () => {
  it('объединяет общий путь файлов, показывает пустые папки и суммарный размер', () => {
    const file = new File(['abc'], 'Акт.txt');
    const result = previewUpload({
      files: [
        { name: 'Март/Оригиналы/Акт.txt', file },
        { name: 'Март/Реестр.txt', file },
      ],
      emptyFolders: ['Март/Сканы', 'Апрель'],
    });
    expect(result.size).toBe(6);
    expect(result.roots).toMatchObject([
      {
        title: 'Март',
        children: [
          { title: 'Оригиналы', children: [{ title: 'Акт.txt', size: 3 }] },
          { title: 'Реестр.txt', size: 3 },
          { title: 'Сканы', children: [] },
        ],
      },
      { title: 'Апрель', children: [] },
    ]);
  });
  it.each(['../Акт.pdf', 'Папка/./Акт.pdf', 'Папка//Акт.pdf', 'Папка/..\\Счёт.pdf', 'X'.repeat(201)])(
    'отклоняет недопустимый путь %s',
    (path) => {
      expect(() => previewUpload({ files: [], emptyFolders: [path] })).toThrow('Недопустимое имя файла или папки');
    },
  );
  it('проверяет вложенность и разрешает выбор больше одного пакета', () => {
    const path = Array(MAX_DOCUMENT_UPLOAD_PATH_SEGMENTS + 1)
      .fill('Папка')
      .join('/');
    expect(() => previewUpload({ files: [], emptyFolders: [path] })).toThrow('Слишком глубокая вложенность папок');
    const emptyFolders = Array.from({ length: MAX_DOCUMENT_UPLOAD_ENTRIES + 1 }, (_, i) => 'Папка ' + i);
    expect(previewUpload({ files: [], emptyFolders }).roots).toHaveLength(emptyFolders.length);
  });
});
