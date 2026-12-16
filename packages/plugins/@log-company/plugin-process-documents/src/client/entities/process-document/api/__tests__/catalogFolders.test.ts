/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { describe, expect, it } from 'vitest';
import { permitCatalogFolders, runCatalogFolders, runCatalogTitle } from '../catalogFolders';

describe('Стандартные папки файлового менеджера', () => {
  it('показывает порядковый номер машины и не подменяет его внутренним ID при ограничении прав', () => {
    const row = { id: '900600', vehicle: { registration_number: 'А123ВС' } };
    expect(runCatalogTitle({ ...row, run_number: 46 })).toBe('ТС №46 - А123ВС');
    expect(runCatalogTitle(row)).toBe('Транспортное средство - А123ВС');
    expect(runCatalogTitle({ id: 900600, run_number: '  ' })).toBe('Транспортное средство');
  });

  it('помещает машину в год и месяц самой ранней связанной поставки', () => {
    const years = runCatalogFolders([
      {
        id: '87',
        run_number: 87,
        vehicle: { registration_number: 'А123ВС' },
        shipments: [{ createdAt: '2026-11-14' }, { createdAt: '2026-10-29' }],
      },
      { id: '88', run_number: 88, shipments: [{ createdAt: '2026-11-15' }] },
    ]);

    expect(years).toEqual([
      {
        id: '2026',
        title: '2026',
        children: [
          { id: '2026-11', title: 'Ноябрь', items: [{ id: '88', title: 'ТС №88' }] },
          { id: '2026-10', title: 'Октябрь', items: [{ id: '87', title: 'ТС №87 - А123ВС' }] },
        ],
      },
    ]);
  });

  it('определяет месяц машины по календарю Владивостока', () => {
    const [year] = runCatalogFolders([{ id: '87', shipments: [{ createdAt: '2026-10-31T14:05:00.000Z' }] }]);
    expect(year.children?.[0]).toMatchObject({ id: '2026-11', title: 'Ноябрь' });
  });

  it('создаёт подпапки только при нескольких разных типах под одним номером и статусом', () => {
    const folders = permitCatalogFolders([
      { id: '1', internal_number: '14', status: 'valid', document_type: 'declaration_of_conformity', title: 'ДС-001' },
      { id: '2', internal_number: '14', status: 'valid', document_type: 'declaration_of_conformity', title: 'ДС-002' },
      { id: '3', internal_number: '14', status: 'suspended', document_type: 'state_registration_certificate' },
      {
        id: '4',
        internal_number: '15',
        status: 'terminated',
        document_type: 'declaration_of_conformity',
        title: '  ДС-004  ',
      },
      {
        id: '5',
        internal_number: '15',
        status: 'terminated',
        document_type: 'certificate_of_conformity',
        title: 'СС-005',
      },
      {
        id: '6',
        internal_number: '15',
        status: 'terminated',
        document_type: 'certificate_of_conformity',
        title: 'СС-006',
      },
      {
        id: '7',
        internal_number: '15',
        status: 'terminated',
        document_type: 'state_registration_certificate',
        title: 'RU.012/2026',
      },
      {
        id: '8',
        internal_number: '15',
        status: 'terminated',
        document_type: 'state_registration_certificate',
        title: ' ',
      },
    ]);

    expect(folders.map(({ title }) => title)).toEqual(['Действителен', 'Приостановлен', 'Прекращен']);
    expect(folders[0].children?.[0]).toEqual({ id: '14', title: '14', attachments: ['1', '2'] });
    expect(folders[1].children?.[0].attachments).toEqual(['3']);
    expect(folders[2].children?.[0].children).toEqual([
      { id: 'document-4', title: 'ДС — ДС-004', attachments: ['4'] },
      { id: 'document-5', title: 'СС — СС-005', attachments: ['5'] },
      { id: 'document-6', title: 'СС — СС-006', attachments: ['6'] },
      { id: 'document-7', title: 'СГР — RU.012/2026', attachments: ['7'] },
      { id: 'document-8', title: 'СГР', attachments: ['8'] },
    ]);
  });

  it('группирует файлы по вкладке, фактическому статусу и внутреннему номеру', () => {
    const folders = permitCatalogFolders(
      [
        { id: '1', internal_number: 14, workspace_section: 'active', status: 'suspended' },
        { id: '2', internal_number: 14, workspace_section: 'archived', status: 'suspended' },
        { id: '3', internal_number: 14, workspace_section: 'resumed', status: 'valid' },
        { id: '4', internal_number: 15, status: 'terminated' },
        { id: '5', internal_number: 14, workspace_section: 'archived', status: 'valid' },
      ],
      true,
    );

    expect(folders).toEqual([
      {
        id: 'active',
        title: 'В работе',
        children: [
          {
            id: 'suspended',
            title: 'Приостановлен',
            children: [{ id: '14', title: '14', attachments: ['1'] }],
          },
        ],
      },
      {
        id: 'archived',
        title: 'Архив',
        children: [
          { id: 'valid', title: 'Действителен', children: [{ id: '14', title: '14', attachments: ['5'] }] },
          { id: 'suspended', title: 'Приостановлен', children: [{ id: '14', title: '14', attachments: ['2'] }] },
          { id: 'terminated', title: 'Прекращен', children: [{ id: '15', title: '15', attachments: ['4'] }] },
        ],
      },
      {
        id: 'resumed',
        title: 'Возобновлённые',
        children: [{ id: 'valid', title: 'Действителен', children: [{ id: '14', title: '14', attachments: ['3'] }] }],
      },
    ]);
  });

  it('открывает пустые вкладки, показывает номера при разных типах и оставляет один тип в папке номера', () => {
    const declaration = { internal_number: 14, status: 'valid', document_type: 'declaration_of_conformity' };
    const certificate = { ...declaration, document_type: 'certificate_of_conformity' };
    const [active, archived, resumed] = permitCatalogFolders(
      [
        { ...declaration, id: '1', title: 'Д-001/2026' },
        { ...declaration, id: '2', title: 'Д-002/2026' },
        { ...certificate, id: '3', title: 'С-003/2026' },
        { ...certificate, id: '4', internal_number: 15 },
      ],
      true,
    );

    expect(active.children?.[0].children).toEqual([
      {
        id: '14',
        title: '14',
        children: [
          { id: 'document-1', title: 'ДС — Д-001/2026', attachments: ['1'] },
          { id: 'document-2', title: 'ДС — Д-002/2026', attachments: ['2'] },
          { id: 'document-3', title: 'СС — С-003/2026', attachments: ['3'] },
        ],
      },
      { id: '15', title: '15', attachments: ['4'] },
    ]);
    expect(archived.children).toEqual([]);
    expect(resumed.children).toEqual([]);
  });
});
