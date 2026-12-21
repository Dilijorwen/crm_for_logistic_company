/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { describe, expect, it } from 'vitest';
import { EaeuResponseParser } from '../EaeuResponseParser';
import { FsaResponseParser } from '../FsaResponseParser';

describe('registry response parsers', () => {
  it('читает ГОСТы СС из всех позиций продукции и объединяет повторные номера', () => {
    const card = new FsaResponseParser().parseCard('certificate_of_conformity', {
      idCertificate: 3671429,
      idStatus: 6,
      number: 'РОСС RU С-CN.НЕ40.В.00208/26',
      idTechnicalReglaments: [],
      product: {
        identifications: [
          { name: 'Канаты', standards: [{ designation: 'ГОСТ 3241-91', idStandard: 123 }] },
          {
            name: 'Канаты стальные',
            standards: [
              { designation: ' гост  3241–91 ', name: '"Канаты стальные. Технические условия"' },
              { designation: 'ГОСТ IEC 62115-2022', name: '«Игрушки (электрические)»' },
              { designation: 'Соответствие', name: 'ГОСТ 30407-2019' },
            ],
          },
        ],
      },
      documents: { complianceStandards: [{ designation: 'ГОСТ 1111-99' }] },
      testingLabs: [{ protocols: [{ standards: [{ designation: 'ГОСТ 2222-99' }] }] }],
    });
    expect(card.technicalRegulations).toEqual([
      { docNum: 'ГОСТ 3241-91', name: 'Канаты стальные. Технические условия' },
      { docNum: 'ГОСТ IEC 62115-2022', name: 'Игрушки (электрические)' },
    ]);
  });

  it.each([
    { type: 'certificate_of_conformity', id: { idCertificate: 3157442 }, ids: [11, 24] },
    { type: 'declaration_of_conformity', id: { idDeclaration: 20010254 }, ids: [4501729] },
  ] as const)('отдаёт приоритет ТР в карточке ФСА $type', ({ type, id, ids }) => {
    const card = new FsaResponseParser().parseCard(type, {
      ...id,
      idStatus: 6,
      idTechnicalReglaments: ids,
      product: { identifications: [{ name: 'Продукт', standards: [{ designation: 'ГОСТ IEC 60335-1-2015' }] }] },
    });
    expect(card.technicalRegulations).toEqual(ids.map((fsaId) => ({ fsaId })));
  });

  it.each([undefined, null, '11', [null], [0]].map((ids) => ({ ids })))(
    'отклоняет повреждённый список ТР $ids вместо подстановки ГОСТ',
    ({ ids }) => {
      expect(() =>
        new FsaResponseParser().parseCard('declaration_of_conformity', {
          idDeclaration: 17088937,
          idStatus: 6,
          idTechnicalReglaments: ids,
          product: { identifications: [{ name: 'Посуда', standards: [{ designation: 'ГОСТ 30407-2019' }] }] },
        }),
      ).toThrow('identifiers');
    },
  );

  it('не принимает повреждённый список ГОСТов за пустой', () => {
    expect(() =>
      new FsaResponseParser().parseCard('declaration_of_conformity', {
        idDeclaration: 17088937,
        idStatus: 6,
        idTechnicalReglaments: [],
        product: { identifications: [{ name: 'Посуда', standards: { designation: 'ГОСТ 30407-2019' } }] },
      }),
    ).toThrow('standards');
  });

  it('reads manufacturer addresses, not applicants or production sites', () => {
    expect(
      new FsaResponseParser().parseCard('certificate_of_conformity', {
        idCertificate: 2,
        idStatus: 6,
        number: 'DOC',
        certRegDate: '2026-01-01',
        idTechnicalReglaments: [],
        product: { identifications: [{ name: 'Продукция' }] },
        applicant: { fullName: 'Заявитель' },
        manufacturer: {
          fullName: 'Завод',
          addresses: [
            { fullAddress: 'Адрес изготовителя' },
            { fullAddress: 'Адрес изготовителя' },
            { fullAddress: 'Второй адрес' },
          ],
        },
        manufacturerFilials: [{ addresses: [{ fullAddress: 'Площадка' }] }],
      }),
    ).toMatchObject({ manufacturerName: 'Завод', manufacturerAddress: 'Адрес изготовителя\nВторой адрес' });
    expect(
      new EaeuResponseParser().parseCard({
        id: 'uuid',
        data: {
          NUMB_DOC: 'СГР',
          DATE_DOC: '2026-01-01',
          NAME_PROD: 'Продукция',
          STATUS: null,
          FIRMMADE_NAME: 'Завод',
          FIRMMADE_ADDR: 'Адрес изготовителя',
          FIRMGET_ADDR: 'Адрес заявителя',
        },
      }),
    ).toMatchObject({
      manufacturerName: 'Завод',
      manufacturerAddress: 'Адрес изготовителя',
    });
  });
  it('uses exact title matching for FSA search and normalizes certificate dates', () => {
    const parser = new FsaResponseParser();
    expect(
      parser.findExactSearchId(
        {
          items: [
            { id: 1, number: 'DOC-10' },
            { id: 2, number: 'DOC-1' },
          ],
        },
        'DOC-1',
      ),
    ).toBe('2');
    expect(
      parser.parseCard('certificate_of_conformity', {
        idCertificate: 2,
        idStatus: 15,
        number: 'DOC-1',
        certRegDate: '2026-08-26',
        certEndDate: '25.08.2031',
        idTechnicalReglaments: [17],
        product: {
          fullName: 'Общее описание, которое не используется',
          identifications: [{ name: 'Игрушка 1' }, { name: 'Игрушка 2' }],
        },
      }),
    ).toMatchObject({
      externalId: '2',
      status: 'suspended',
      validUntil: '2031-08-25',
      productInformation: 'Игрушка 1\nИгрушка 2',
      technicalRegulations: [{ fsaId: 17 }],
    });
  });

  it('parses an open-ended FSA declaration for a single product', () => {
    expect(
      new FsaResponseParser().parseCard('declaration_of_conformity', {
        idDeclaration: 21892284,
        idStatus: 6,
        number: 'ЕАЭС N RU Д-RU.РА08.А.38696/26',
        declRegDate: '2026-09-16',
        declEndDate: null,
        idTechnicalReglaments: [6],
        product: { identifications: [{ name: 'лифт' }] },
      }),
    ).toMatchObject({
      externalId: '21892284',
      validFrom: '2026-09-16',
      validUntil: null,
      status: 'valid',
    });
  });

  it('reads document statuses directly from exact search results', () => {
    expect(
      new FsaResponseParser().parseSearchStatus(
        'declaration_of_conformity',
        { items: [{ id: 101, idStatus: 6, number: 'DOC-1' }] },
        'DOC-1',
      ),
    ).toEqual({
      externalId: '101',
      externalStatus: '6',
      documentName: 'DOC-1',
      documentType: 'declaration_of_conformity',
      status: 'valid',
    });
    expect(
      new EaeuResponseParser().parseSearchStatus(
        [{ id: 'uuid', data: { NUMB_DOC: 'SGR-1', STATUS: { name: 'аннулирован' } } }],
        'SGR-1',
      ),
    ).toMatchObject({ externalId: 'uuid', externalStatus: 'аннулирован', status: 'terminated' });
  });

  it('reads an SGR card, ignores dateTo and parses DOC_GIGHARK', () => {
    const parser = new EaeuResponseParser();
    const response = {
      id: 'e5f0f541-e991-4c91-8ad2-81c4ce3fbbc2',
      dateTo: '2100-01-01',
      data: {
        NUMB_DOC: 'BY.1',
        DATE_DOC: '2026-08-27',
        NAME_PROD: 'Блеск для губ',
        STATUS: { name: 'подписан и действует' },
        DOC_GIGHARK: [
          { sourceData: { DOC_GIGHARK_NAME: 'Техническому регламенту ТР ТС 009/2011 — О безопасности продукции' } },
        ],
      },
    };
    expect(parser.parseCard(response)).toMatchObject({
      documentName: 'BY.1',
      validUntil: null,
      status: 'valid',
      technicalRegulations: [{ docNum: 'ТР ТС 009/2011', name: 'О безопасности продукции' }],
    });
  });

  it('distinguishes a malformed search response from an empty result in FSA and EAEU', () => {
    const fsa = new FsaResponseParser();
    const eaeu = new EaeuResponseParser();

    expect(fsa.findExactSearchId({ items: [] }, 'DOC')).toBeNull();
    expect(eaeu.findExactSearchId([], 'DOC')).toBeNull();
    expect(() => fsa.findExactSearchId({ error: 'unavailable' }, 'DOC')).toThrow('has no items array');
    expect(() => eaeu.findExactSearchId({ error: 'unavailable' }, 'DOC')).toThrow('is not an array');
    expect(() => fsa.findExactSearchId({ items: [{ number: 'DOC' }] }, 'DOC')).toThrow('ID is missing');
    expect(() => eaeu.findExactSearchId([{ data: { NUMB_DOC: 'DOC' } }], 'DOC')).toThrow('ID is missing');
  });

  it('turns an unknown registry status into a parsing error', () => {
    expect(() =>
      new EaeuResponseParser().parseCard({
        id: 'uuid',
        data: { NUMB_DOC: 'DOC', DATE_DOC: '2026-01-01', NAME_PROD: 'Product', STATUS: { name: 'draft' } },
      }),
    ).toThrow('unsupported document status');
  });
});
