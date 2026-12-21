/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { describe, expect, it } from 'vitest';
import { uniqueRegulations } from '../TechnicalRegulation';

describe('технические регламенты', () => {
  const reference = { docNum: 'ТР ТС 001/2011', fsaId: 5, name: 'Регламент' };

  it('объединяет данные разных реестров, сохраняя первое непустое название', () => {
    const partial = { ...reference, name: null };
    const named = { ...reference, fsaId: null };
    expect(uniqueRegulations([partial, named, { ...reference, name: 'Другое название' }])).toEqual([reference]);
    expect(uniqueRegulations([named, partial])).toEqual([reference]);
    expect(partial.name).toBeNull();
    expect(named.fsaId).toBeNull();
  });

  it.each([{ fsaId: 6 }, { docNum: 'ТР ТС 002/2011' }])('отклоняет несовместимые идентификаторы %j', (change) => {
    expect(() => uniqueRegulations([reference, { ...reference, ...change }])).toThrow(
      expect.objectContaining({ code: 'TECHNICAL_REGULATION_CONFLICT', isTemporary: false }),
    );
  });
});
