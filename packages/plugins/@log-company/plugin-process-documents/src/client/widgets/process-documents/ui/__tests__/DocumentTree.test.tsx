/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

// @vitest-environment jsdom

import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { DocumentsList, FormDocumentListContext } from '../DocumentsList';
import type { UploadPicker } from '../DocumentUploadPicker';

vi.mock('@nocobase/client', () => ({ Plugin: class {}, css: () => '' }));

const file = { id: 32, title: 'Опись', original_filename: 'Опись.xlsx', file_size: 2048 };
const folder = { id: 31, title: 'Счета', file_size: 4096 };

describe('Дерево документов', () => {
  it('меняет дату и автора независимо сразу во всех раскрытых папках', async () => {
    const audit = {
      createdAt: '2026-03-01T10:20:00',
      updatedAt: '2026-03-05T14:30:00',
      author: 'Создатель',
      updatedByName: 'Иванова А. В.',
    };
    render(
      <DocumentsList
        files={[]}
        folderNavigation={{
          folderId: null,
          folders: [{ ...folder, ...audit }],
          breadcrumbs: [],
          renderChildren: () => <DocumentsList files={[{ ...file, ...audit }]} />,
        }}
      />,
    );
    const open = screen.getByRole('button', { name: folder.title });
    fireEvent.click(open);
    expect(screen.getAllByRole('group', { name: 'Столбцы документов' })).toHaveLength(1);
    expect(screen.getAllByText('05.03.2026 14:30')).toHaveLength(2);
    expect(screen.getAllByText('Создатель')).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'Дата изменения' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Дата создания' }));
    expect(screen.getAllByText('01.03.2026 10:20')).toHaveLength(2);
    expect(screen.getAllByText('Создатель')).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'Кто создал' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Кто изменил' }));
    expect(open).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getAllByText(audit.updatedByName)).toHaveLength(2);
    fireEvent.click(open);
    fireEvent.click(open);
    expect(screen.getAllByText(audit.updatedByName)).toHaveLength(2);
    expect(screen.getAllByText('01.03.2026 10:20')).toHaveLength(2);
  });

  it('сортирует отдельно файлы и папки и сохраняет цель перетаскивания', async () => {
    const drop = vi.fn();
    const picker = { current: { drop, choose: vi.fn() } } as React.RefObject<UploadPicker>;
    const target = { upload: vi.fn() };
    const second = { id: 8, title: 'Акты', updatedAt: '2026-10-25' };
    const { container } = render(
      <DocumentsList
        files={[file, { id: 5, title: 'Акт.pdf', file_size: 10 }]}
        uploadPicker={picker}
        uploadTo={(entry) => (entry?.id === second.id ? target : undefined)}
        folderNavigation={{ folderId: null, breadcrumbs: [], folders: [folder, second] }}
      />,
    );
    const names = () => Array.from(container.querySelectorAll('.process-documents-name-text'), (el) => el.textContent);
    fireEvent.click(screen.getByRole('button', { name: 'Имя' }));
    expect(names()).toEqual(['Акт.pdf', 'Опись.xlsx', 'Акты', 'Счета']);
    const dataTransfer = { types: ['Files'], files: [new File(['test'], 'Акт.pdf')] };
    fireEvent.drop(screen.getByText('Акты'), { dataTransfer });
    expect(drop).toHaveBeenCalledWith(target, dataTransfer);
    fireEvent.click(screen.getByRole('button', { name: 'Размер' }));
    expect(names()).toEqual(['Акт.pdf', 'Опись.xlsx', 'Счета', 'Акты']);
    fireEvent.click(screen.getByRole('button', { name: 'Дата изменения' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Сначала новые' }));
    expect(names()).toEqual(['Опись.xlsx', 'Акт.pdf', 'Акты', 'Счета']);
  });

  it('показывает файлы перед папками и сворачивает только ветку под указателем', () => {
    const previewFile = vi.fn();
    render(
      <DocumentsList
        files={[file]}
        previewFile={previewFile}
        extraFolders={[
          {
            id: 'root',
            title: 'Процесс',
            children: (
              <DocumentsList
                files={[{ id: 7, title: 'Акт.pdf' }]}
                folderNavigation={{
                  folders: [folder],
                  folderId: null,
                  breadcrumbs: [],
                  renderChildren: () => <DocumentsList files={[{ id: 1, title: 'Накладная.pdf' }]} />,
                }}
              />
            ),
          },
          { id: 'other', title: 'Другое', children: <DocumentsList files={[{ id: 5, title: 'Архив.zip' }]} /> },
        ]}
      />,
    );
    const names = () =>
      screen
        .getAllByRole('button')
        .filter((button) => button.classList.contains('process-documents-name'))
        .map((button) => button.getAttribute('aria-label'));
    expect(names()).toEqual(['Опись.xlsx', 'Процесс', 'Другое']);
    fireEvent.click(screen.getByText('Опись.xlsx'));
    expect(previewFile).toHaveBeenCalledWith(file);
    expect(screen.getByText('2.0 КБ')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Другое'));
    fireEvent.click(screen.getByText('Процесс'));
    expect(screen.getByText('4.0 КБ')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Счета'));
    expect(names()).toEqual(['Опись.xlsx', 'Процесс', 'Счета', 'Другое']);
    const nested = screen.getByText('Накладная.pdf');
    fireEvent.wheel(nested, { deltaX: -100, deltaY: 0 });
    expect(screen.queryByText('Накладная.pdf')).toBeNull();
    expect(screen.getByRole('button', { name: 'Счета' })).toHaveAttribute('aria-expanded', 'false');
    fireEvent.touchStart(screen.getByText('Акт.pdf'), { touches: [{ clientX: 10, clientY: 9 }] });
    fireEvent.touchEnd(screen.getByText('Акт.pdf'), { changedTouches: [{ clientX: 102, clientY: 8 }] });
    expect(screen.getByRole('button', { name: 'Процесс' })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByText('Архив.zip')).toBeInTheDocument();
  });

  it('не направляет перетаскивание из закрытой для записи подпапки в её родителя', async () => {
    const drop = vi.fn();
    const choose = vi.fn();
    const picker = { current: { drop, choose } } as React.RefObject<UploadPicker>;
    const target = { upload: vi.fn() };
    render(
      <DocumentsList
        files={[]}
        uploadPicker={picker}
        uploadTo={() => target}
        folderNavigation={{
          folderId: null,
          folders: [folder],
          breadcrumbs: [],
          renderChildren: () => <DocumentsList files={[file]} />,
        }}
      />,
    );
    const dataTransfer = { types: ['Files'], files: [new File(['test'], 'Акт.pdf')] };
    fireEvent.click(screen.getByText('Счета'));
    fireEvent.drop(screen.getByText('Опись.xlsx'), { dataTransfer });
    expect(drop).not.toHaveBeenCalled();
    fireEvent.drop(screen.getByText('Счета'), { dataTransfer });
    expect(drop).toHaveBeenCalledWith(target, dataTransfer);
    expect(screen.queryByRole('button', { name: /Добавить в папку/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Действия: Счета' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Загрузить папку' }));
    expect(choose).toHaveBeenCalledWith(target, 'folder');
  });

  it('показывает статус удаления и возвращает одну папку без повторной загрузки или раскрытия', () => {
    const undoRemoval = vi.fn();
    const renderChildren = vi.fn();
    render(
      <FormDocumentListContext.Provider
        value={{ controls: () => null, files: [], undoRemoval, removals: ['file:32', 'folder:31'] }}
      >
        <DocumentsList
          files={[file]}
          folderNavigation={{ folderId: null, folders: [folder], breadcrumbs: [], renderChildren }}
        />
      </FormDocumentListContext.Provider>,
    );
    const row = screen.getByText('Счета').closest<HTMLElement>('.process-documents-row');
    if (!row) throw new Error('В списке нет строки папки');
    expect(screen.getAllByText('К удалению')).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'Счета' })).toBeDisabled();
    fireEvent.click(within(row).getByRole('button', { name: 'Вернуть' }));
    expect(undoRemoval).toHaveBeenCalledWith('folder:31');
    expect(renderChildren).not.toHaveBeenCalled();
  });
});
