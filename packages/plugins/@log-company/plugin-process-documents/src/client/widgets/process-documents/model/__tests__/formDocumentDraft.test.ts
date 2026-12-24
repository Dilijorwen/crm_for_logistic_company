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
import { prepareFormRemoval } from '../formDocumentDraft';

const deletionVersion = 'a'.repeat(64);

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
