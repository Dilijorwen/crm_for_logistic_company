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
  createUniqueDocumentName,
  safeStorageExtension,
  sanitizeDocumentName,
  splitRelativeDocumentName,
  uniqueWindowsName,
} from '../DocumentName';

describe('DocumentName', () => {
  it('normalizes paths and preserves nested upload folders', () => {
    expect(splitRelativeDocumentName('Договоры/2026/контракт.pdf')).toEqual({
      folders: ['Договоры', '2026'],
      filename: 'контракт.pdf',
    });
    expect(sanitizeDocumentName('../опасный\\файл.txt')).toBe('.._опасный_файл.txt');
  });

  it('creates stable unique names and safe storage extensions', () => {
    expect(createUniqueDocumentName('invoice.pdf', ['invoice.pdf', 'invoice (1).pdf'], true)).toBe('invoice (2).pdf');
    expect(createUniqueDocumentName('Договоры', ['Договоры'], false)).toBe('Договоры (1)');
    expect(safeStorageExtension('archive.TAR.GZ')).toBe('.gz');
    expect(safeStorageExtension('payload.<script>')).toBe('.script');
  });

  it('обезвреживает имена устройств Windows, в том числе с пробелами перед расширением', () => {
    const names = new Map<string, number>();
    expect(uniqueWindowsName('CON .pdf', true, names)).toBe('_CON.pdf');
    expect(uniqueWindowsName('nul    .txt', true, names)).toBe('_nul.txt');
    expect(uniqueWindowsName('lpt1', false, names)).toBe('_lpt1');
    expect(uniqueWindowsName('Договор\uD800.pdf', true, names)).toBe('Договор_.pdf');
  });

  it('сохраняет расширение и уникальность при обрезке по байтам UTF-8', () => {
    const names = new Map<string, number>();
    const base = 'Поставка采购📂'.repeat(16);
    const first = uniqueWindowsName(base + '1.pdf', true, names);
    const second = uniqueWindowsName(base + '2.pdf', true, names);
    expect(first).toMatch(/\.pdf$/);
    expect(second).toMatch(/ \(2\)\.pdf$/);
    for (const name of [first, second]) {
      expect(Buffer.byteLength(name)).toBeLessThanOrEqual(255);
      expect(Buffer.from(name).toString()).toBe(name);
      expect(name.length).toBeLessThanOrEqual(200);
    }
  });
});
