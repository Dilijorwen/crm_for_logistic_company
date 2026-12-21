/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { act, renderHook, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { useDocumentAccess } from '../useDocumentAccess';

it('не применяет разрешение от предыдущей записи после смены контекста', async () => {
  let allow: () => void;
  const earlier = new Promise<{ canWrite: boolean }>((resolve) => {
    allow = () => resolve({ canWrite: true });
  });
  const load = vi.fn().mockReturnValueOnce(earlier).mockResolvedValue({ canWrite: false });
  const { result, rerender } = renderHook(({ key }) => useDocumentAccess(key, load), {
    initialProps: { key: 'first' },
  });
  rerender({ key: 'second' });
  await waitFor(() => expect(result.current?.permissions).toEqual({ canWrite: false }));
  await act(async () => allow());
  expect(result.current?.permissions).toEqual({ canWrite: false });
});

it('не запрашивает доступ без ключа и скрывает результат сразу при смене записи', async () => {
  const load = vi.fn().mockResolvedValueOnce({ canWrite: true }).mockRejectedValueOnce(new Error('Отказ'));
  const { result, rerender } = renderHook(({ key }: { key?: string }) => useDocumentAccess(key, load), {
    initialProps: {} as { key?: string },
  });
  expect(load).not.toHaveBeenCalled();
  rerender({ key: 'first' });
  await waitFor(() => expect(result.current?.permissions).toEqual({ canWrite: true }));
  rerender({ key: 'second' });
  expect(result.current).toBeUndefined();
  await waitFor(() => expect(result.current?.error).toBe('Отказ'));
  expect(result.current?.permissions).toBeUndefined();
});
