/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { createMockDatabase, SnowflakeIdField, type Database, type FieldOptions, type Model } from '@nocobase/database';
import actions from '@nocobase/actions';
import { ResourceManager } from '@nocobase/resourcer';
import type { Plugin } from '@nocobase/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import documentTechnicalRegulationsDefinition from '../collections/documentTechnicalRegulations';
import permitDocumentsDefinition from '../collections/permitDocuments';
import technicalRegulationsDefinition from '../collections/technicalRegulations';
import {
  companyPermitDocumentsField,
  permitDocumentCompanyField,
} from '../infrastructure/metadata/permitDocumentAssociationFields';
import { PermitDocumentValidationHooks } from '../interfaces/hooks/PermitDocumentValidationHooks';
import { AssignPermitDocumentNumber } from '../application/AssignPermitDocumentNumber';
import { NocoBasePermitDocumentNumberingRepository } from '../infrastructure/nocobase/NocoBasePermitDocumentNumberingRepository';
import { PermitDocumentNumberingHooks } from '../interfaces/hooks/PermitDocumentNumberingHooks';
import { PermitDocumentManagedFieldsGuard } from '../interfaces/http/PermitDocumentManagedFieldsGuard';
import {
  NocoBasePermitDocumentRepository,
  PERMIT_DOCUMENT_WORKSPACE_STATUS_CHANGED,
} from '../infrastructure/nocobase/NocoBasePermitDocumentRepository';
import type { RegistryDocument } from '../domain/permit-document/RegistryDocument';
import { PermitDocumentNumberingError } from '../domain/permit-document/PermitDocumentNumbering';
import { SynchronizePermitDocument } from '../application/SynchronizePermitDocument';
import { FsaResponseParser } from '../infrastructure/registry/FsaResponseParser';

describe('permit documents persistence', () => {
  let database: Database;
  let resourcer: ResourceManager;
  let registryRepository: NocoBasePermitDocumentRepository;
  const assertCanLink = vi.fn(async (_id: string) => {});

  beforeEach(async () => {
    database = await createMockDatabase();
    assertCanLink.mockClear();
    let generatedId = 9000;
    const app = { snowflakeIdGenerator: { generate: () => ++generatedId } };
    SnowflakeIdField.setApp(app);
    await database.clean({ drop: true });
    database.collection({ name: 'users', fields: [{ type: 'string', name: 'nickname' }] });
    database.collection({
      name: 'attachments',
      autoGenId: false,
      fields: [
        { type: 'snowflakeId', name: 'id', primaryKey: true, allowNull: false },
        { type: 'string', name: 'filename' },
      ],
    });
    const companies = database.collection({
      name: 'our_companies',
      autoGenId: false,
      fields: [
        { type: 'snowflakeId', name: 'id', primaryKey: true, allowNull: false },
        { type: 'string', name: 'name', allowNull: false },
      ],
    });
    database.collection(documentTechnicalRegulationsDefinition);
    database.collection(technicalRegulationsDefinition);
    // SQLite's column rebuild flattens composite unique indexes. Apply the production indexes after sync.
    const { indexes, ...definition } = permitDocumentsDefinition;
    const permitDocuments = database.collection(definition);
    const { name: companyFieldName, ...companyField } = permitDocumentCompanyField;
    const { name: reverseFieldName, ...reverseField } = companyPermitDocumentsField;
    permitDocuments.addField(companyFieldName, companyField as FieldOptions);
    companies.addField(reverseFieldName, reverseField as FieldOptions);
    const pluginForDatabase = { db: database, app } as unknown as Plugin;
    registryRepository = new NocoBasePermitDocumentRepository(pluginForDatabase);
    new PermitDocumentValidationHooks(pluginForDatabase, registryRepository).register();
    resourcer = new ResourceManager();
    resourcer.define({ name: 'permit_documents', actions: { create: actions.create, update: actions.update } });
    const plugin = { db: database, app: { resourcer } } as unknown as Plugin;
    new PermitDocumentManagedFieldsGuard(plugin).register();
    const numbering = new NocoBasePermitDocumentNumberingRepository(plugin);
    new PermitDocumentNumberingHooks(
      plugin,
      numbering,
      new AssignPermitDocumentNumber(numbering, { assertCanLink }),
    ).register();
    await database.sync({ force: true });
    if (!indexes?.length) throw new Error('Expected permit document indexes');
    for (const index of indexes) {
      if (!index.fields) throw new Error('Expected index fields');
      await database.sequelize.getQueryInterface().addIndex('permit_documents', { ...index, fields: index.fields });
    }
  });

  afterEach(async () => {
    await database.close();
  });

  async function createRegistryDocument(title = 'ДС-1', externalId = '51') {
    const documents = database.getRepository('permit_documents');
    const record = await documents.create({
      values: { title, document_type: 'declaration_of_conformity' },
    });
    const id = String(record.get('id'));
    const identity = { id, title, documentType: 'declaration_of_conformity' } as const;
    const valid: RegistryDocument = {
      externalId,
      externalStatus: '6',
      documentName: identity.title,
      documentType: identity.documentType,
      status: 'valid',
      validFrom: '2026-02-01',
      validUntil: '2027-01-31',
      productInformation: 'Продукт',
      technicalRegulations: [],
    };
    return { documents, id, identity, valid };
  }

  it('сохраняет неизменившиеся связи при повторном и частичном обновлении регламентов', async () => {
    const { id, identity, valid } = await createRegistryDocument();
    const regulations = database.getRepository('technical_regulations');
    const links = database.getRepository('document_technical_regulations');
    const one = { docNum: 'ТР ТС 001/2011', fsaId: 1, name: null };
    const two = { docNum: 'ТР ТС 002/2011', fsaId: 2, name: 'Ручное название' };
    const three = { docNum: 'ТР ТС 003/2011', fsaId: null, name: null };
    const sync = (items: Parameters<typeof registryRepository.applySuccess>[3]) =>
      registryRepository.applySuccess(identity, valid, identity.title, items, new Date());
    const linksOf = () => links.find({ filter: { document_id: id } });
    await sync([two, one, { ...two, fsaId: null }]);
    expect(await linksOf()).toHaveLength(2);
    const existing = (await registryRepository.findTechnicalRegulationsByFsaIds([2]))[0];
    const retainedLink = async () =>
      String(
        (
          await links.findOne({
            filter: { document_id: id, technical_regulation_id: existing.id },
          })
        ).get('id'),
      );
    const originalLink = await retainedLink();
    await sync([one, two]);
    expect(await retainedLink()).toBe(originalLink);
    await sync([three, { ...two, name: 'Новое название' }]);
    expect(await retainedLink()).toBe(originalLink);
    expect(await linksOf()).toHaveLength(2);
    expect(await regulations.count()).toBe(3);
    expect(await registryRepository.findTechnicalRegulationsByFsaIds([2])).toEqual([existing]);
    await sync([]);
    expect(await linksOf()).toHaveLength(0);
    expect(await regulations.count()).toBe(3);
  });

  it('откатывает всё обновление при конфликте номера и ID ФСА с сохранённым регламентом', async () => {
    const { id, documents, identity, valid } = await createRegistryDocument();
    const regulations = database.getRepository('technical_regulations');
    const current = { docNum: 'ТР ТС 002/2011', fsaId: 2, name: 'Исходный' };
    const other = { docNum: 'ТР ТС 001/2011', fsaId: 1, name: null };
    await registryRepository.applySuccess(identity, valid, identity.title, [current], new Date());
    await expect(
      registryRepository.applySuccess(
        identity,
        { ...valid, status: 'terminated' },
        identity.title,
        [other, { ...current, fsaId: 3 }],
        new Date(),
      ),
    ).rejects.toMatchObject({ code: 'TECHNICAL_REGULATION_CONFLICT', isTemporary: false });
    expect((await documents.findOne({ filterByTk: id })).get('status')).toBe('valid');
    expect(await regulations.count()).toBe(1);
    expect(await database.getRepository('document_technical_regulations').count({ filter: { document_id: id } })).toBe(
      1,
    );
  });

  it('синхронизирует два документа с общими регламентами, полученными в обратном порядке', async () => {
    const first = await createRegistryDocument();
    const second = await createRegistryDocument('ДС-2', '52');
    const one = { docNum: 'ТР ТС 001/2011', fsaId: 1, name: null };
    const two = { docNum: 'ТР ТС 002/2011', fsaId: 2, name: 'Регламент' };
    const sync = ({ identity, valid }: typeof first, regulations: (typeof one | typeof two)[]) =>
      registryRepository.applySuccess(identity, valid, identity.title, regulations, new Date());
    const results =
      database.sequelize.getDialect() === 'postgres'
        ? await Promise.all([sync(first, [one, two]), sync(second, [two, one])])
        : [await sync(first, [one, two]), await sync(second, [two, one])];
    expect(results).toEqual(['UPDATED', 'UPDATED']);
    expect(await database.getRepository('technical_regulations').count()).toBe(2);
    const links = database.getRepository('document_technical_regulations');
    for (const { id } of [first, second]) {
      expect(await links.count({ filter: { document_id: id } })).toBe(2);
    }
  });

  it.runIf(process.env.DB_DIALECT === 'postgres')(
    'сохраняет ручное название регламента при одновременной синхронизации',
    async () => {
      const { identity, valid } = await createRegistryDocument();
      const regulations = database.getRepository('technical_regulations');
      const regulation = { docNum: 'ТР ТС 001/2011', fsaId: 1, name: 'Из реестра' };
      await regulations.create({ values: { id: '3001', doc_num: regulation.docNum } });
      const manual = await database.sequelize.transaction();
      await database.sequelize.query("update technical_regulations set name = 'Вручную' where id = 3001", {
        transaction: manual,
      });
      const synchronization = registryRepository.applySuccess(
        identity,
        valid,
        identity.title,
        [regulation],
        new Date(),
      );
      try {
        await vi.waitFor(
          async () => {
            const [rows] = await database.sequelize.query(
              'select exists (select 1 from pg_locks where not granted and pg_backend_pid() = any(pg_blocking_pids(pid))) as waiting',
              { transaction: manual },
            );
            expect(rows).toEqual([{ waiting: true }]);
          },
          { timeout: 3000 },
        );
      } finally {
        await manual.commit();
        await synchronization;
      }
      const saved = await regulations.findOne({ filterByTk: '3001' });
      expect(saved.get('name')).toBe('Вручную');
      expect(saved.get('fsa_id')).toBe(1);
    },
  );

  it('archives and resumes status changes from both registry paths, preserving manual moves', async () => {
    const { documents, id, identity, valid } = await createRegistryDocument();
    const reloaded = () => documents.findOne({ filterByTk: id });
    const checkedAt = new Date('2026-12-01T10:00:00Z');
    const listener = vi.fn();
    database.on(PERMIT_DOCUMENT_WORKSPACE_STATUS_CHANGED, listener);

    expect(await registryRepository.applySuccess(identity, valid, identity.title, [], checkedAt)).toBe('UPDATED');
    expect((await reloaded()).get('workspace_section')).toBe('active');
    expect(listener).not.toHaveBeenCalled();

    const suspended = { ...valid, status: 'suspended', externalStatus: '15' } as const;
    expect(await registryRepository.applyStatusCheck(identity, '51', suspended, checkedAt)).toBe('UPDATED');
    expect((await reloaded()).get('workspace_section')).toBe('archived');
    expect(listener).toHaveBeenLastCalledWith(
      expect.objectContaining({
        documentId: id,
        previousStatus: 'valid',
        status: 'suspended',
        previousSection: 'active',
        section: 'archived',
        validUntil: valid.validUntil,
        transaction: expect.anything(),
      }),
    );
    expect(await registryRepository.applySuccess(identity, valid, identity.title, [], checkedAt)).toBe('UPDATED');
    expect((await reloaded()).get('workspace_section')).toBe('resumed');
    expect(listener).toHaveBeenLastCalledWith(
      expect.objectContaining({
        previousStatus: 'suspended',
        status: 'valid',
        previousSection: 'archived',
        section: 'resumed',
      }),
    );

    expect(await registryRepository.moveWorkspaceSection(id, 'archived', { title: 'Другая запись' })).toBe(false);
    expect(await registryRepository.moveWorkspaceSection(id, 'active', { title: identity.title })).toBe(true);
    expect(listener).toHaveBeenCalledTimes(2);
    expect(await registryRepository.applyStatusCheck(identity, '51', suspended, checkedAt)).toBe('UPDATED');
    expect(await registryRepository.applyStatusCheck(identity, '51', valid, checkedAt)).toBe('UPDATED');
    expect((await reloaded()).get('workspace_section')).toBe('active');
    expect((await reloaded()).get('workspace_manual')).toBe(true);
    expect(await registryRepository.applyStatusCheck(identity, '51', valid, checkedAt)).toBe('UPDATED');
    expect(listener).toHaveBeenCalledTimes(4);
  });

  it('rolls back a factual change and section move if notification enqueue fails', async () => {
    const documents = database.getRepository('permit_documents');
    const record = await documents.create({
      values: { title: 'ДС-2', document_type: 'declaration_of_conformity' },
    });
    const id = String(record.get('id'));
    const identity = { id, title: 'ДС-2', documentType: 'declaration_of_conformity' } as const;
    const valid: RegistryDocument = {
      externalId: '52',
      externalStatus: '6',
      documentName: identity.title,
      documentType: identity.documentType,
      status: 'valid',
      validFrom: '2026-02-01',
      validUntil: '2027-01-31',
      productInformation: 'Продукт',
      technicalRegulations: [],
    };
    const checkedAt = new Date('2026-12-01T10:00:00Z');
    await registryRepository.applySuccess(identity, valid, identity.title, [], checkedAt);
    database.on(PERMIT_DOCUMENT_WORKSPACE_STATUS_CHANGED, async () => {
      throw new Error('test outbox failure');
    });

    await expect(
      registryRepository.applyStatusCheck(identity, '52', { ...valid, status: 'terminated' }, checkedAt),
    ).rejects.toThrow('test outbox failure');
    const saved = await documents.findOne({ filterByTk: id });
    expect(saved.get('status')).toBe('valid');
    expect(saved.get('workspace_section')).toBe('active');
  });

  it('«Проверить сейчас» заменяет ручной ГОСТ только у проверяемой ДС, проверка статуса сохраняет выбор', async () => {
    const first = await createRegistryDocument('РОСС RU Д-CN.РА01.В.45512/26', '22114373');
    const other = await createRegistryDocument('РОСС RU Д-CN.РА01.В.36060/22', '17088937');
    const manual = { docNum: 'ГОСТ 30407-2019', name: 'Посуда стеклянная', fsaId: null };
    const now = new Date('2026-12-21T01:00:00Z');
    for (const { identity, valid } of [first, other]) {
      await registryRepository.applySuccess(identity, valid, identity.title, [manual], now);
    }
    const regulations = database.getRepository('technical_regulations');
    const links = database.getRepository('document_technical_regulations');
    const linkedNumbers = async (id: string) => {
      const rows: Model[] = await links.find({ filter: { document_id: id } });
      const ids = rows.map((row) => row.get('technical_regulation_id'));
      const linked: Model[] = await regulations.find({ filter: { id: { $in: ids } } });
      return linked.map((row) => row.get('doc_num'));
    };
    await registryRepository.applyStatusCheck(first.identity, first.valid.externalId, first.valid, now);
    expect(await linkedNumbers(first.id)).toEqual([manual.docNum]);

    const name = 'Посуда хозяйственная из листового алюминия. Общие технические условия';
    const standard = { designation: 'ГОСТ 17151-2019', name: `"${name}"` };
    const gateway = {
      findByTitle: vi.fn(),
      findStatusByTitle: vi.fn(),
      getByExternalId: async () =>
        new FsaResponseParser().parseCard('declaration_of_conformity', {
          idDeclaration: 22114373,
          number: first.identity.title,
          idStatus: 6,
          declRegDate: '2026-11-03',
          declEndDate: '2031-11-02',
          idTechnicalReglaments: [],
          product: { identifications: [{ name: 'Посуда', standards: [standard, standard] }] },
        }),
    };
    const catalog = { getTechnicalRegulations: vi.fn() };
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const sync = new SynchronizePermitDocument(registryRepository, gateway, { now: () => now }, logger, catalog);
    for (let attempt = 0; attempt < 2; attempt++) {
      await expect(sync.execute(first.id)).resolves.toBe('SUCCESS');
      expect(await linkedNumbers(first.id)).toEqual([standard.designation]);
    }
    expect(await linkedNumbers(other.id)).toEqual([manual.docNum]);
    expect(await regulations.count()).toBe(2);
    const saved = await regulations.findOne({ filter: { doc_num: standard.designation } });
    expect(saved.get('name')).toBe(name);
    expect(saved.get('fsa_id')).toBeNull();
    expect(catalog.getTechnicalRegulations).not.toHaveBeenCalled();
  });

  it.each(['initial', 'rebound'])(
    'saves Submit with %s ID field hooks, optional company and a mutual related document',
    async (fieldState) => {
      if (fieldState === 'rebound') {
        // Reproduce metadata reloading's hook order without rebuilding Sequelize attributes.
        const idField = database.getCollection('permit_documents').getField('id');
        const generateId: (model: Model) => void = idField.listener;
        database.off('permit_documents.beforeValidate', generateId);
        database.on('permit_documents.beforeValidate', generateId);
      }
      const company = await database
        .getRepository('our_companies')
        .create({ values: { id: '1001', name: 'Компания' } });
      async function submit(values: Record<string, unknown>) {
        const context = {
          db: database,
          request: {
            path: '/api/permit_documents:create',
            method: 'POST',
            querystring: 'updateAssociationValues[]=company',
            body: values,
          },
          body: undefined as unknown,
        };
        await resourcer.middleware({ prefix: '/api' })(context, async () => {});
        const record = context.body as { get(key: string): unknown };
        expect(record.get('id')).toBeTruthy();
        return record;
      }
      const first = await submit({
        title: 'СС-1',
        document_type: 'certificate_of_conformity',
        company: company.toJSON(),
      });
      const second = await submit({ title: 'ДС-2', document_type: 'declaration_of_conformity' });
      const third = await submit({
        title: 'СС-3',
        document_type: 'certificate_of_conformity',
        company: company.toJSON(),
        related_document: { id: first.get('id'), title: 'Не изменять исходный документ' },
      });
      const repository = database.getRepository('permit_documents');
      expect(await repository.count()).toBe(3);
      expect(String(first.get('internal_number'))).toBe('1');
      expect(String(second.get('internal_number'))).toBe('2');
      expect(String(third.get('internal_number'))).toBe('1');
      expect(String(first.get('company_id'))).toBe('1001');
      const reloadedSecond = await repository.findOne({ filterByTk: String(second.get('id')) });
      expect(reloadedSecond.get('company_id')).toBeNull();
      expect(String(third.get('related_document_id'))).toBe(String(first.get('id')));
      const reloadedFirst = await repository.findOne({ filterByTk: String(first.get('id')) });
      expect(String(reloadedFirst.get('related_document_id'))).toBe(String(third.get('id')));
      expect(reloadedFirst.get('title')).toBe('СС-1');
    },
  );

  it('saves manual marking, keeps it when changing the registry identity, and allows clearing it', async () => {
    const repository = database.getRepository('permit_documents');
    const marking = 'ZHEJIANG RELIABLE INDUSTRIAL AND TRAIDING CO., LTD';
    const created = await repository.create({
      values: { title: 'ДС-1', document_type: 'declaration_of_conformity', marking },
    });
    const filterByTk = created.get('id');
    expect((await repository.findOne({ filterByTk })).get('marking')).toBe(marking);

    await repository.update({ filterByTk, values: { marking: 'Марка A\nМарка Б' } });
    await repository.update({ filterByTk, values: { title: 'ДС-2' } });
    const updated = await repository.findOne({ filterByTk });
    expect(updated.get('sync_status')).toBe('PENDING');
    expect(updated.get('marking')).toBe('Марка A\nМарка Б');

    await repository.update({ filterByTk, values: { marking: null } });
    expect((await repository.findOne({ filterByTk })).get('marking')).toBeNull();
  });

  it.each(['ordinary', 'rented'])(
    'edits %s regulations through Submit and preserves the dictionary',
    async (category) => {
      const regulations = database.getRepository('technical_regulations');
      await regulations.create({ values: { id: '3001', doc_num: 'ТР ТС 008/2011' } });
      await database.getRepository('permit_documents').create({
        values: {
          id: '2001',
          title: 'ДС-1',
          document_type: 'declaration_of_conformity',
          category,
          ...(category === 'rented' ? { rental_from: '2026-01-01', rental_until: '2099-01-01' } : {}),
        },
      });
      async function submit(values: Record<string, unknown>) {
        const context = {
          db: database,
          request: {
            path: '/api/permit_documents:update',
            method: 'POST',
            querystring: 'filterByTk=2001&updateAssociationValues[]=technical_regulations',
            body: values,
          },
          body: undefined as unknown,
          throw: (status: number, message: string) => {
            throw Object.assign(new Error(message), { status });
          },
        };
        await resourcer.middleware({ prefix: '/api' })(context, async () => {});
      }
      const selections = { technical_regulations: [{ id: '3001', doc_num: 'Injected' }] };
      await submit(structuredClone(selections));
      await submit(structuredClone(selections));
      expect((await regulations.findOne({ filterByTk: '3001' })).get('doc_num')).toBe('ТР ТС 008/2011');
      const links = database.getRepository('document_technical_regulations');
      expect(await links.count({ filter: { document_id: '2001', technical_regulation_id: '3001' } })).toBe(1);
      await expect(submit({ technical_regulations: ['9999'] })).rejects.toMatchObject({ status: 422 });
      expect(await links.count()).toBe(1);
      const document = await database.getRepository('permit_documents').findOne({ filterByTk: '2001' });
      expect(document.get('title')).toBe('ДС-1');
      expect(document.get('sync_status')).toBe('PENDING');
      await submit({ technical_regulations: [] });
      expect(await links.count()).toBe(0);
    },
  );

  async function manualValues() {
    await database.getRepository('our_companies').create({ values: { id: '1001', name: 'Компания' } });
    await database.getRepository('technical_regulations').create({ values: { id: '3001', doc_num: 'ТР ТС 008/2011' } });
    await database.getRepository('attachments').create({ values: { id: '4001', filename: 'document.pdf' } });
    return {
      id: '2001',
      title: 'ДОБ-1',
      category: 'voluntary',
      document_type: 'certificate_of_conformity',
      company: '1001',
      valid_from: '2026-01-01',
      valid_until: '2099-12-31',
      product_information: 'Продукция',
      manufacturer_name: 'Завод',
      manufacturer_address: 'Адрес завода',
      technical_regulations: ['3001'],
      documents: ['4001'],
    };
  }

  it('creates a complete voluntary document, keeps manual values on edit and requires all associations', async () => {
    const repository = database.getRepository('permit_documents');
    const values = await manualValues();
    const listener = vi.fn();
    database.on(PERMIT_DOCUMENT_WORKSPACE_STATUS_CHANGED, listener);
    const document = await repository.create({ values });
    expect(listener).not.toHaveBeenCalled();
    expect(document.get('workspace_section')).toBe('active');
    expect(document.get('sync_status')).toBe('NOT_REQUIRED');
    expect(document.get('status')).toBe('valid');
    expect(document.get('period_until')).toBe('2099-12-31');
    expect(document.get('external_id')).toBeNull();
    expect(document.get('name')).toContain('от 01.01.2026 до 31.12.2099');
    await repository.update({
      filterByTk: '2001',
      values: { product_information: 'Новая продукция', valid_until: '2020-12-31', valid_from: '2020-01-01' },
    });
    const updated = await repository.findOne({ filterByTk: '2001' });
    expect(updated.get('product_information')).toBe('Новая продукция');
    expect(updated.get('status')).toBe('terminated');
    expect(updated.get('workspace_section')).toBe('archived');
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledWith(
      expect.objectContaining({
        previousStatus: 'valid',
        status: 'terminated',
        previousSection: 'active',
        section: 'archived',
        validUntil: '2020-12-31',
      }),
    );
    await expect(repository.update({ filterByTk: '2001', values: { technical_regulations: [] } })).rejects.toThrow(
      'Заполните',
    );
    await expect(repository.update({ filterByTk: '2001', values: { documents: [] } })).rejects.toThrow('Заполните');
    await expect(repository.update({ filterByTk: '2001', values: { company: null } })).rejects.toThrow('Заполните');
    await expect(
      repository.create({
        values: { id: '2002', title: 'Обычный', document_type: 'certificate_of_conformity', related_document: '2001' },
      }),
    ).rejects.toThrow('нельзя связывать');
    expect(await repository.count()).toBe(1);
  });

  it('moves voluntary documents when their local term expires and keeps a manual section', async () => {
    const documents = database.getRepository('permit_documents');
    const values = await manualValues();
    await documents.create({ values });
    const date = '2099-12-31';
    const listener = vi.fn();
    database.on(PERMIT_DOCUMENT_WORKSPACE_STATUS_CHANGED, listener);

    await registryRepository.applyLocalState('2001', 'voluntary', '2000-12-31', 'terminated');
    expect(listener).not.toHaveBeenCalled();
    await registryRepository.applyLocalState('2001', 'voluntary', date, 'terminated');
    const expired = await documents.findOne({ filterByTk: '2001' });
    expect(expired.get('status')).toBe('terminated');
    expect(expired.get('workspace_section')).toBe('archived');
    expect(listener).toHaveBeenCalledTimes(1);

    await registryRepository.moveWorkspaceSection('2001', 'active');
    await registryRepository.applyLocalState('2001', 'voluntary', date, 'terminated');
    const manuallyMoved = await documents.findOne({ filterByTk: '2001' });
    expect(manuallyMoved.get('workspace_section')).toBe('active');
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('stores rental dates independently, permits renewal and rejects company and invalid periods', async () => {
    const repository = database.getRepository('permit_documents');
    const values = {
      id: '2001',
      title: 'АРЕНДА-1',
      category: 'rented',
      document_type: 'declaration_of_conformity',
      rental_from: '2026-01-01',
      rental_until: '2099-01-01',
    };
    const document = await repository.create({ values });
    expect(document.get('period_from')).toBe('2026-01-01');
    expect(document.get('period_until')).toBe('2099-01-01');
    expect(document.get('valid_from')).toBeNull();
    await repository.update({ filterByTk: '2001', values: { rental_until: '2100-01-01' } });
    expect((await repository.findOne({ filterByTk: '2001' })).get('period_until')).toBe('2100-01-01');
    await expect(
      repository.create({ values: { ...values, id: '2002', title: 'BAD', rental_until: '2025-01-01' } }),
    ).rejects.toThrow('даты');
    await expect(
      repository.create({ values: { ...values, id: '2002', title: 'BAD', company: '1001' } }),
    ).rejects.toThrow('компании');
  });

  it('creates PENDING and returns the document through the company one-to-many relation', async () => {
    const company = await database
      .getRepository('our_companies')
      .create({ values: { id: '1001', name: 'Log Company' } });
    const permitDocument = await database.getRepository('permit_documents').create({
      values: {
        id: '2001',
        title: '  ЕАЭС N RU Д-CN.РА07.В.50111/26  ',
        document_type: 'declaration_of_conformity',
        company: company.get('id'),
      },
    });

    expect(permitDocument.get('title')).toBe('ЕАЭС N RU Д-CN.РА07.В.50111/26');
    expect(permitDocument.get('name')).toBe('ЕАЭС N RU Д-CN.РА07.В.50111/26');
    expect(permitDocument.get('sync_status')).toBe('PENDING');
    expect(permitDocument.get('valid_from')).toBeNull();
    const companyDocuments = await database.getRepository('our_companies.permit_documents', company.get('id')).find();
    expect(companyDocuments).toHaveLength(1);
  });

  it('creates a permit document without a company', async () => {
    const permitDocument = await database.getRepository('permit_documents').create({
      values: {
        id: '2006',
        title: 'DOC-WITHOUT-COMPANY',
        document_type: 'certificate_of_conformity',
      },
    });
    const [rows] = (await database.sequelize.query('select company_id from permit_documents where id = :documentId', {
      replacements: { documentId: permitDocument.get('id') },
    })) as unknown as [Array<{ company_id: string | null }>, unknown];

    expect(rows[0].company_id).toBeNull();
    expect(permitDocument.get('sync_status')).toBe('PENDING');
  });

  it('enforces at most one company per document and a global document identity', async () => {
    const first = await database.getRepository('our_companies').create({ values: { id: '1002', name: 'First' } });
    const second = await database.getRepository('our_companies').create({ values: { id: '1003', name: 'Second' } });
    await database.getRepository('permit_documents').create({
      values: { id: '2002', title: 'DOC-1', document_type: 'certificate_of_conformity', company: first.get('id') },
    });
    await expect(
      database.getRepository('permit_documents').create({
        values: { id: '2003', title: 'DOC-1', document_type: 'certificate_of_conformity', company: second.get('id') },
      }),
    ).rejects.toThrow();
  });

  it('rejects an unsupported document type at the repository boundary', async () => {
    const company = await database.getRepository('our_companies').create({ values: { id: '1004', name: 'Third' } });
    await expect(
      database.getRepository('permit_documents').create({
        values: { id: '2004', title: 'DOC-OTHER', document_type: 'other', company: company.get('id') },
      }),
    ).rejects.toThrow('Выберите тип документа: ДС, СС или СГР.');
  });

  it('enforces one join row per document and technical regulation', async () => {
    const company = await database.getRepository('our_companies').create({ values: { id: '1005', name: 'Fourth' } });
    await database.getRepository('permit_documents').create({
      values: { id: '2005', title: 'DOC-TR', document_type: 'declaration_of_conformity', company: company.get('id') },
    });
    await database.getRepository('technical_regulations').create({
      values: { id: '3001', fsa_id: 17, doc_num: 'ТР ТС 008/2011', name: 'О безопасности игрушек' },
    });
    await database.getRepository('document_technical_regulations').create({
      values: { id: '4001', document_id: '2005', technical_regulation_id: '3001' },
    });
    await expect(
      database.getRepository('document_technical_regulations').create({
        values: { id: '4002', document_id: '2005', technical_regulation_id: '3001' },
      }),
    ).rejects.toThrow();
  });

  it('numbers all document types together and reuses the smallest deleted number', async () => {
    const repository = database.getRepository('permit_documents');
    const first = await repository.create({
      values: { id: '8001', title: 'FIRST', document_type: 'declaration_of_conformity' },
    });
    const second = await repository.create({
      values: { id: '8002', title: 'SECOND', document_type: 'certificate_of_conformity' },
    });
    const third = await repository.create({
      values: { id: '8003', title: 'THIRD', document_type: 'state_registration_certificate' },
    });
    expect([first, second, third].map((document) => String(document.get('internal_number')))).toEqual(['1', '2', '3']);
    await repository.destroy({ filterByTk: String(second.get('id')) });
    const fourth = await repository.create({
      values: { id: '8004', title: 'FOURTH', document_type: 'declaration_of_conformity' },
    });
    expect(String(fourth.get('internal_number'))).toBe('2');
    expect(String((await repository.findOne({ filterByTk: third.get('id') })).get('internal_number'))).toBe('3');
  });

  it('creates a symmetric pair, rejects a third document and preserves the number when one partner is deleted', async () => {
    const repository = database.getRepository('permit_documents');
    const first = await repository.create({
      values: { id: '8101', title: 'FIRST', document_type: 'certificate_of_conformity' },
    });
    const second = await repository.create({
      values: {
        id: '8102',
        title: 'SECOND',
        document_type: 'declaration_of_conformity',
        related_document: { id: first.get('id') },
      },
    });
    const left = await repository.findOne({ filterByTk: String(first.get('id')), appends: ['related_document'] });
    const right = await repository.findOne({ filterByTk: String(second.get('id')), appends: ['related_document'] });
    expect(String(left.get('internal_number'))).toBe('1');
    expect(String(right.get('internal_number'))).toBe('1');
    expect(String(left.get('related_document_id'))).toBe(String(second.get('id')));
    expect(String(right.get('related_document_id'))).toBe(String(first.get('id')));
    expect((left.toJSON() as { related_document: { title: string } }).related_document.title).toBe('SECOND');
    expect((right.toJSON() as { related_document: { title: string } }).related_document.title).toBe('FIRST');
    await expect(
      repository.create({
        values: {
          id: '8103',
          title: 'THIRD',
          document_type: 'declaration_of_conformity',
          related_document: first.get('id'),
        },
      }),
    ).rejects.toThrow('уже есть связанный документ');
    expect(await repository.count()).toBe(2);
    await repository.destroy({ filterByTk: String(first.get('id')) });
    const survivor = await repository.findOne({ filterByTk: String(second.get('id')) });
    expect(survivor.get('related_document_id')).toBeNull();
    const next = await repository.create({
      values: { id: '8104', title: 'NEXT', document_type: 'certificate_of_conformity' },
    });
    expect(String(next.get('internal_number'))).toBe('2');
    await repository.destroy({ filterByTk: String(second.get('id')) });
    const reused = await repository.create({
      values: { id: '8105', title: 'REUSED', document_type: 'declaration_of_conformity' },
    });
    expect(String(reused.get('internal_number'))).toBe('1');
  });

  it('links, replaces and clears a pair through Submit while keeping both documents consistent', async () => {
    const repository = database.getRepository('permit_documents');
    const first = await repository.create({
      values: { id: '8201', title: 'FIRST', document_type: 'certificate_of_conformity' },
    });
    const second = await repository.create({
      values: {
        id: '8202',
        title: 'SECOND',
        category: 'rented',
        document_type: 'declaration_of_conformity',
        rental_from: '2026-01-01',
        rental_until: '2099-01-01',
      },
    });
    const third = await repository.create({
      values: { id: '8203', title: 'THIRD', document_type: 'certificate_of_conformity' },
    });
    const submit = async (related_document: unknown) => {
      const context = {
        db: database,
        request: {
          path: '/api/permit_documents:update',
          method: 'POST',
          querystring: 'filterByTk=8201',
          body: { related_document },
        },
        body: undefined as unknown,
      };
      await resourcer.middleware({ prefix: '/api' })(context, async () => {});
    };
    const pairState = async (id: unknown) => {
      const document = await repository.findOne({ filterByTk: String(id) });
      const relatedId = document.get('related_document_id');
      return [String(document.get('internal_number')), relatedId == null ? null : String(relatedId)];
    };
    await submit({ id: second.get('id'), title: 'Не менять' });
    await submit({ id: second.get('id') });
    expect(await pairState(first.get('id'))).toEqual(['2', '8202']);
    expect(await pairState(second.get('id'))).toEqual(['2', '8201']);
    expect((await repository.findOne({ filterByTk: String(second.get('id')) })).get('title')).toBe('SECOND');

    await expect(submit(first.get('id'))).rejects.toMatchObject({ code: 'SELF_RELATED_DOCUMENT' });
    assertCanLink
      .mockImplementationOnce(async () => {})
      .mockRejectedValueOnce(
        new PermitDocumentNumberingError('RELATED_DOCUMENT_ACCESS_DENIED', 'Нет прав на связь с выбранным документом.'),
      );
    await expect(submit(third.get('id'))).rejects.toMatchObject({ status: 403 });
    expect(await pairState(first.get('id'))).toEqual(['2', '8202']);
    expect(await pairState(second.get('id'))).toEqual(['2', '8201']);
    expect(await pairState(third.get('id'))).toEqual(['3', null]);
    await submit(third.get('id'));
    expect(await pairState(first.get('id'))).toEqual(['3', '8203']);
    expect(await pairState(second.get('id'))).toEqual(['2', null]);
    expect(await pairState(third.get('id'))).toEqual(['3', '8201']);

    await submit(null);
    expect(await pairState(first.get('id'))).toEqual(['1', null]);
    expect(await pairState(third.get('id'))).toEqual(['3', null]);
    await expect(
      repository.update({ filterByTk: String(first.get('id')), values: { internal_number: 99 } }),
    ).rejects.toThrow('назначается автоматически');
    await repository.update({ filterByTk: String(first.get('id')), values: { title: 'FIRST-UPDATED' } });
    expect(String((await repository.findOne({ filterByTk: String(first.get('id')) })).get('internal_number'))).toBe(
      '1',
    );
  });

  it('rejects SGR for rented permits on create and update', async () => {
    const repository = database.getRepository('permit_documents');
    const values = {
      title: 'АРЕНДА-2',
      category: 'rented',
      document_type: 'state_registration_certificate',
      rental_from: '2026-01-01',
      rental_until: '2099-01-01',
    };
    await expect(repository.create({ values })).rejects.toMatchObject({ code: 'RENTED_DOCUMENT_TYPE' });
    const rented = await repository.create({ values: { ...values, document_type: 'certificate_of_conformity' } });
    await expect(
      repository.update({ filterByTk: rented.get('id'), values: { document_type: values.document_type } }),
    ).rejects.toMatchObject({ code: 'RENTED_DOCUMENT_TYPE' });
  });

  it('rejects missing, self and multiple references without consuming a number', async () => {
    const repository = database.getRepository('permit_documents');
    const values = { id: '9001', title: 'FAILED', document_type: 'declaration_of_conformity' };
    await expect(repository.create({ values: { ...values, related_document: '9002' } })).rejects.toThrow('не найден');
    await expect(repository.create({ values: { ...values, related_document: ['9002', '9003'] } })).rejects.toThrow(
      'один существующий',
    );
    await expect(repository.create({ values: { ...values, related_document: '9001' } })).rejects.toThrow();
    const created = await repository.create({ values });
    expect(String(created.get('internal_number'))).toBe('1');
  });

  it('rolls back both ends of a pair when the surrounding transaction fails', async () => {
    const repository = database.getRepository('permit_documents');
    const first = await repository.create({
      values: { id: '8301', title: 'FIRST', document_type: 'certificate_of_conformity' },
    });
    await expect(
      database.sequelize.transaction(async (transaction) => {
        await repository.create({
          values: {
            id: '8302',
            title: 'SECOND',
            document_type: 'declaration_of_conformity',
            related_document: first.get('id'),
          },
          transaction,
        });
        throw new Error('Transaction cancelled');
      }),
    ).rejects.toThrow('Transaction cancelled');
    expect(await repository.count()).toBe(1);
    expect((await repository.findOne({ filterByTk: String(first.get('id')) })).get('related_document_id')).toBeNull();
    const second = await repository.create({
      values: {
        id: '8302',
        title: 'SECOND',
        document_type: 'declaration_of_conformity',
        related_document: first.get('id'),
      },
    });
    expect(String(second.get('internal_number'))).toBe('1');
  });
});
