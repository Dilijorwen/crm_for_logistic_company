/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { describe, expect, it } from 'vitest';
import { mentionQuery, prepareMentions, updateTags } from '../discussionMentions';

describe('Разметка черновика', () => {
  const tag = { type: 'user' as const, label: 'Анна', id: '1', offset: 0 };
  it('не распознаёт почту и уже выбранного сотрудника как начало поиска', () => {
    expect(mentionQuery('a@local', 7, [])).toBeUndefined();
    expect(mentionQuery('@Анна привет', 12, [tag])).toBeUndefined();
    expect(mentionQuery('Текст (@ДТ)', 10, [])).toMatchObject({ query: 'ДТ', offset: 7 });
  });
  it('сдвигает метку при вставке, учитывает эмодзи и снимает привязку при исправлении имени', () => {
    const tags = updateTags([tag], '@Анна', '  🚚 @Анна', 5);
    expect(prepareMentions('  🚚 @Анна', { requestId: 'key', tags })).toEqual({
      text: '🚚 @',
      submission: { requestId: 'key', mentions: [{ type: 'user', id: '1', offset: 3 }] },
    });
    expect(updateTags(tags, '  🚚 @Анна', '  🚚 @Антон', 11)).toEqual([]);
  });
  it('при удалении первой из двух одинаковых подписей сохраняет ID второй', () => {
    const tags = [tag, { ...tag, id: '2', offset: 6 }];
    expect(updateTags(tags, '@Анна @Анна', '@Анна', 0)).toEqual([{ ...tag, id: '2' }]);
  });
});
