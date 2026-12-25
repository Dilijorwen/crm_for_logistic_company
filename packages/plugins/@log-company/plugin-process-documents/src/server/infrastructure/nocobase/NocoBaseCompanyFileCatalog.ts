/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Database, Filter, Model, MultipleRelationRepository } from '@nocobase/database';
import { Op, Transaction } from '@nocobase/database';
import type PluginFileManager from '@nocobase/plugin-file-manager/server';
import type { TransactionContext } from '../../application/ports/ProcessDocumentsRepository';
import {
  catalogListPageSize,
  type CatalogCompanyVisibility,
  type CatalogListQuery,
  type CatalogReaderQuery,
  type CatalogSectionRuleSet,
} from '../../application/ReadCompanyFileCatalog';
import { runCatalogFolders, runCatalogTitle } from '../../../contracts/catalogFolders';
import type { CatalogItem } from '../../../contracts/documentCatalog';
import type { DocumentSection } from '../../../contracts/processDocuments';
import { documentSectionRulesCollection } from '../../collections/processDocumentSectionRules';
import { ProcessDocumentsError } from '../../domain/documents/DocumentErrors';
import { readProcessRows } from './readProcessRows';
import { indexSectionRules, readVedTargets } from './NocoBaseDocumentSectionRules';
import { catalogAttachment, catalogAuthorFields, catalogMetadata, openCatalogAttachment } from './catalogAttachment';

function visibilityFilter(field: string, visibility?: CatalogCompanyVisibility): Filter {
  if (!visibility) return {};
  if (visibility.defaultVisible && !visibility.exceptions.length) return {};
  return { [field]: { [visibility.defaultVisible ? '$notIn' : '$in']: visibility.exceptions } };
}

export class NocoBaseCompanyFileCatalog {
  constructor(
    private readonly database: Database,
    private readonly storage: Pick<PluginFileManager, 'getFileStream'> | 'metadata',
  ) {}

  async sectionRules(sections: readonly DocumentSection[]): Promise<CatalogSectionRuleSet[]> {
    const names = sections.includes('allFiles') ? [...sections, 'companyFiles', 'vedLegacy'] : sections;
    const rows = await this.database.getCollection(documentSectionRulesCollection).model.findAll({
      where: { [Op.or]: names.map((section) => ({ id: { [Op.like]: `${section}:%` } })) },
      attributes: ['id', 'rules'],
    });
    return indexSectionRules(rows).sections;
  }

  vedTargets() {
    return readVedTargets(this.database);
  }

  async list(query: CatalogReaderQuery, page: number, visibility?: CatalogCompanyVisibility) {
    const limit = catalogListPageSize;
    const offset = (page - 1) * limit;
    if (query.kind === 'contractAttachments') {
      return this.withContract(query.companyId, query.contractId, async (relation, transaction, active) => {
        const canDownload = query.checkAccess(active);
        const [files, total] = await relation.findAndCount({
          fields: ['id', 'title', 'extname', 'filename', 'size', 'createdAt', 'updatedAt'],
          appends: catalogAuthorFields(this.database, 'attachments'),
          sort: ['title', 'id'],
          limit,
          offset,
          transaction,
        });
        return {
          rows: files.map((file: Model) => ({ ...catalogAttachment(file, query.contractId), canDownload })),
          total,
        };
      });
    }
    const { collection, label, filter } = this.ownerQuery(query, visibility);
    const withStatus = query.kind === 'companies' && this.database.getCollection(collection).getField('is_active');
    const [owners, total] = await this.database.getRepository(collection).findAndCount({
      fields: ['id', label, 'createdAt', 'updatedAt', ...(withStatus ? ['is_active'] : [])],
      appends: [
        ...catalogAuthorFields(this.database, collection),
        ...(query.kind === 'runs' ? ['vehicle.registration_number'] : []),
      ],
      sort: [label, 'id'],
      limit,
      offset,
      filter: visibility?.ownerIds ? { ...filter, id: { $in: visibility.ownerIds } } : filter,
    });
    const rows: CatalogItem[] = owners.map((owner) => {
      const id = String(owner.get('id'));
      const value = owner.get(label) ?? id;
      const title =
        query.kind === 'runs'
          ? runCatalogTitle(owner.get({ plain: true }))
          : query.kind === 'shipments'
            ? `Поставка №${value}`
            : String(value);
      return { id, title, ...catalogMetadata(owner), ...(withStatus && { isActive: owner.get('is_active') === true }) };
    });
    return { rows, total };
  }

  private ownerQuery(
    query: Exclude<CatalogListQuery, { kind: 'contractAttachments' }>,
    visibility?: CatalogCompanyVisibility,
  ): { collection: string; label: string; filter: Filter } {
    switch (query.kind) {
      case 'companies':
        return {
          collection: 'our_companies',
          label: 'name',
          filter: { ...visibilityFilter('id', visibility), ...(query.runId && { 'shipments.runs.id': query.runId }) },
        };
      case 'contracts':
        return {
          collection: 'contracts',
          label: 'name',
          filter: {
            'importers.id': query.companyId,
            ...(query.active ? { is_active: true } : { $or: [{ is_active: false }, { is_active: null }] }),
          },
        };
      case 'runs':
        return {
          collection: 'transport_runs',
          label: 'run_number',
          filter: { 'shipments.company_id': query.companyId },
        };
      case 'shipments': {
        let companies = query.companyId ? { company_id: query.companyId } : visibilityFilter('company_id', visibility);
        if (visibility?.readableOrphans) {
          companies = {
            $or: [
              { $and: [companies, { company_id: { $ne: null } }] },
              { company_id: null, id: { $in: visibility.readableOrphans } },
            ],
          };
        }
        return {
          collection: 'shipments',
          label: 'shipment_number',
          filter: { 'runs.id': query.runId ?? null, ...companies },
        };
      }
    }
  }

  async orphanRunShipments(runId: string) {
    const rows: Model[] = await this.database.getRepository('shipments').find({
      fields: ['id'],
      filter: { 'runs.id': runId, company_id: null },
    });
    return rows.map((row) => String(row.get('id')));
  }

  processRows() {
    return readProcessRows(this.database);
  }

  async runFolders(companyId: string, runIds?: string[]) {
    const runs = this.database.getRepository('transport_runs');
    const rows: Model[] = await runs.find({
      filter: { 'shipments.company_id': companyId, ...(runIds && { id: { $in: runIds } }) },
      fields: ['id', 'run_number'],
      appends: ['shipments.createdAt', 'vehicle.registration_number'],
      sort: ['id'],
    });
    return runCatalogFolders(rows.map((run) => run.get({ plain: true })));
  }

  async open(
    companyId: string,
    contractId: string,
    attachmentId: string,
    checkAccess: (active: boolean) => void,
    tx?: TransactionContext,
  ) {
    // A single statement sees both memberships and the contract status in the same snapshot at READ COMMITTED.
    const owner = await this.database.getCollection('contracts').model.findOne({
      attributes: ['id', 'is_active'],
      where: { id: contractId },
      include: [
        { association: 'importers', where: { id: companyId }, attributes: [], required: true },
        { association: 'documents', where: { id: attachmentId }, required: false },
      ],
      subQuery: false,
      transaction: tx as Transaction | undefined,
    });
    if (!owner) throw new ProcessDocumentsError('OWNER_NOT_FOUND', 'Контракт не найден в компании.');
    checkAccess(owner.get('is_active') === true);
    const [file] = (owner.get('documents') as Model[] | undefined) ?? [];
    if (!file) throw new ProcessDocumentsError('DOCUMENT_NOT_FOUND', 'Вложение не найдено.');
    return openCatalogAttachment(this.storage, file);
  }

  private withContract<T>(
    companyId: string,
    contractId: string,
    read: (relation: MultipleRelationRepository, transaction: Transaction, active: boolean) => Promise<T>,
  ) {
    // Membership in importers and membership in documents must describe the same version of the contract.
    return this.database.sequelize.transaction(
      { isolationLevel: Transaction.ISOLATION_LEVELS.REPEATABLE_READ },
      async (transaction) => {
        const owner = await this.database.getRepository('contracts').findOne({
          fields: ['id', 'is_active'],
          filter: { id: contractId, 'importers.id': companyId },
          transaction,
        });
        if (!owner) throw new ProcessDocumentsError('OWNER_NOT_FOUND', 'Контракт не найден в компании.');
        return read(
          this.database.getRepository<MultipleRelationRepository>('contracts.documents', contractId),
          transaction,
          owner.get('is_active') === true,
        );
      },
    );
  }
}
