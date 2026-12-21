/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { APIClient } from '@nocobase/client';
import { renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { CatalogNode, CatalogSearchHit } from '../../../../../contracts/documentCatalog';
import { DocumentsCatalogApi } from '../../../../entities/process-document';
import { useCatalogSearchNavigation } from '../useCatalogSearchNavigation';

const company = { id: '7', title: 'Компания' };
const root: CatalogNode = { type: 'company', company };
const group = { id: 'year', title: '2026' };
const hit: CatalogSearchHit = {
  id: '4',
  title: 'Папка',
  target: { kind: 'folder' },
  nodes: [root, { type: 'runGroup', company, folder: group }],
  folders: [{ id: '4', title: 'Папка' }],
};

function setup() {
  const request = vi.fn().mockResolvedValue({ data: { folders: [group] } });
  const api = new DocumentsCatalogApi({ request } as unknown as APIClient);
  const onError = vi.fn();
  const visit = vi.fn();
  const hook = renderHook(() => useCatalogSearchNavigation(api, onError));
  return { ...hook, onError, visit, request };
}

it('открывает только последнее выбранное совпадение поиска', async () => {
  const { result, onError, visit } = setup();
  const earlier = result.current.open(root, hit, visit);
  await result.current.open(root, { ...hit, folders: [{ id: '5', title: 'Новая папка' }] }, visit);
  await earlier;
  expect(visit).toHaveBeenCalledOnce();
  expect(visit).toHaveBeenCalledWith(expect.objectContaining({ folderId: '5', path: hit.nodes }));
  expect(onError).not.toHaveBeenCalled();
});

it('игнорирует отменённый переход и ошибку после закрытия окна', async () => {
  const { result, onError, visit, request, unmount } = setup();
  const earlier = result.current.open(root, hit, visit);
  result.current.cancel();
  await earlier;
  request.mockRejectedValueOnce(new Error('Ошибка'));
  const last = result.current.open(root, hit, visit);
  unmount();
  await last;
  expect(visit).not.toHaveBeenCalled();
  expect(onError).not.toHaveBeenCalled();
});

it('показывает ошибку для исчезнувшей папки при актуальном переходе', async () => {
  const { result, onError, visit, request } = setup();
  request.mockResolvedValueOnce({ data: { folders: [] } });
  await result.current.open(root, hit, visit);
  expect(visit).not.toHaveBeenCalled();
  expect(onError).toHaveBeenCalledWith('Папка была перемещена или недоступна.');
});
