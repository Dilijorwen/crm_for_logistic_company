/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { createUserProvider, parseJsonTemplate } from '@nocobase/acl';
import { RelationField } from '@nocobase/database';
import type { Context } from '@nocobase/actions';
import type { Plugin } from '@nocobase/server';
import type { Filter, Model, Transaction } from '@nocobase/database';
import {
  contractAreaId,
  contractStatusSection,
  defaultDocumentSectionRights,
  documentRecordId,
  documentSubsections,
} from '../../../contracts/processDocuments';
import type { SectionPermissions } from '../../../contracts/processDocuments';
import type { DocumentSectionAccess } from '../../application/DocumentSectionAccess';
import { permitSection } from '../../application/ReadPermitCatalog';
import { permitWorkspaceFields } from './NocoBasePermitCatalog';
import { actorsByRole, allowedActors } from '../../application/documentRoleAccess';
import type { CompanyDocumentScope, DocumentScope } from '../../domain/documents/DocumentScope';
import { ProcessDocumentsError } from '../../domain/documents/DocumentErrors';
import type { ProcessDocumentAccess, ProcessDocumentOperation } from '../../application/ports/ProcessDocumentAccess';
import type { DocumentActor, TransactionContext } from '../../application/ports/ProcessDocumentsRepository';

const SHIPMENTS_COLLECTION = 'shipments';

interface PermissionResult {
  params?: {
    filter?: Filter;
    fields?: string[];
    appends?: string[];
    whitelist?: string[];
    blacklist?: string[];
  };
}

interface NocoBaseAuthorizationContext extends Context {
  can?: (input: { resource: string; action: string }) => PermissionResult | null;
}

export class NocoBaseProcessDocumentAccess implements ProcessDocumentAccess {
  constructor(
    private readonly plugin: Plugin,
    private readonly sectionAccess: DocumentSectionAccess,
  ) {}

  async assertAccess(
    shipmentId: string,
    operation: ProcessDocumentOperation,
    actor: DocumentActor,
    transaction?: TransactionContext,
  ): Promise<void> {
    const shipment = await this.plugin.db.getRepository(SHIPMENTS_COLLECTION).findOne({
      filterByTk: shipmentId,
      fields: ['company_id'],
      transaction: transaction as Transaction | undefined,
    });
    if (!shipment) throw new ProcessDocumentsError('SHIPMENT_NOT_FOUND', 'Поставка не найдена.');
    const companyId = this.companyKey(shipment.get('company_id'));
    if (
      !companyId &&
      !(await this.canAccess(SHIPMENTS_COLLECTION, shipmentId, this.actionFor(operation), actor, transaction))
    ) {
      throw new ProcessDocumentsError('SHIPMENT_ACCESS_DENIED', 'Нет доступа к поставке без компании.');
    }
    await this.sectionAccess.assertVed({ shipmentId }, companyId, operation, actor, transaction);
  }

  async documentCompanies(scope: Extract<DocumentScope, { mode: 'shipment' | 'run' }>): Promise<Array<string | null>> {
    if (scope.mode === 'shipment') {
      const shipment = await this.plugin.db.getRepository(SHIPMENTS_COLLECTION).findOne({
        filterByTk: scope.shipmentId,
        fields: ['company_id'],
      });
      return [this.companyKey(shipment?.get('company_id'))];
    }
    const run = await this.plugin.db.getRepository('transport_runs').findOne({
      filterByTk: scope.runId,
      appends: ['shipments.company_id'],
    });
    const companies = this.runCompanies(run?.get('shipments'));
    return companies.size ? [...companies] : [null];
  }

  async cargoOrders(shipmentId: string, actor: DocumentActor) {
    const resource = 'cargo_orders';
    if (!this.plugin.db.getCollection(resource)) return [];
    const filter = await this.permissionFilter(resource, 'list', actor, 'id');
    if (filter === null) return [];
    const shipment =
      (await this.permissionFilter(resource, 'list', actor, 'shipment_id')) ??
      (await this.permissionFilter(resource, 'list', actor, 'shipment.id'));
    if (shipment === null) return [];
    const rows: Model[] = await this.plugin.db.getRepository(resource).find({
      filter: { $and: [{ shipment_id: shipmentId }, filter] },
      fields: ['id'],
      sort: ['-id'],
    });
    return rows.flatMap((row) => {
      const id = documentRecordId(row.get('id'));
      return id ? [{ id, title: 'КГ-' + id }] : [];
    });
  }

  async assertCargoOrderAccess(
    cargoOrderId: string,
    operation: ProcessDocumentOperation,
    actor: DocumentActor,
    transaction?: TransactionContext,
  ): Promise<void> {
    const resource = 'cargo_orders';
    const action = operation === 'read' || operation === 'download' ? 'get' : 'update';
    const filter = await this.permissionFilter(resource, action, actor, undefined, undefined, transaction);
    if (filter === null || !this.plugin.db.getCollection(resource)) {
      throw new ProcessDocumentsError('DOCUMENT_ACCESS_DENIED', 'Нет доступа к документам заказа карго.');
    }
    const record = await this.plugin.db.getRepository(resource).findOne({
      filter: { $and: [{ id: cargoOrderId }, filter] },
      fields: ['id'],
      transaction: transaction as Transaction | undefined,
    });
    if (!record) {
      throw new ProcessDocumentsError(
        actor.isRoot ? 'OWNER_NOT_FOUND' : 'DOCUMENT_ACCESS_DENIED',
        'Заказ карго недоступен.',
      );
    }
  }

  async assertCompanyAccess(
    scope: CompanyDocumentScope,
    operation: ProcessDocumentOperation,
    actor: DocumentActor,
    transaction?: TransactionContext,
  ) {
    if (scope.companyArea === 'permits' && operation !== 'read' && operation !== 'download') {
      throw new ProcessDocumentsError(
        'DOCUMENT_ACCESS_DENIED',
        'Раздел разрешительных документов доступен для просмотра.',
      );
    }
    await this.assertCompanyExists(scope.companyId, transaction);
    const contract = contractAreaId(scope.companyArea);
    if (contract) {
      const { companies, section } = await this.contractPolicy(contract, transaction);
      if (!companies.includes(scope.companyId)) {
        throw new ProcessDocumentsError('DOCUMENT_ACCESS_DENIED', 'Нет доступа к документам этого контракта.');
      }
      await this.sectionAccess.assert(section, scope.companyId, operation, actor, undefined, transaction);
      return;
    }
    const section =
      scope.companyArea === 'company' || scope.companyArea === 'permits' ? scope.companyArea : 'corporate';
    await this.sectionAccess.assert(section, scope.companyId, operation, actor, undefined, transaction);
  }

  async catalogDownload(
    section: 'contracts' | 'permits' | (typeof documentSubsections)[number],
    companyId: string,
    actor: DocumentActor,
    transaction?: TransactionContext,
  ) {
    return this.sectionAccess.allows(section, companyId, 'download', actor, undefined, undefined, transaction);
  }

  async sectionPermissions(
    companyId: string | null,
    actor: DocumentActor,
    transaction?: TransactionContext,
  ): Promise<SectionPermissions> {
    if (companyId) await this.assertCompanyExists(companyId, transaction);
    return {
      sections: await this.sectionAccess.visibleSections(companyId, actor, transaction),
      canManageAccess: actor.isRoot,
    };
  }

  async allowsCompanyFolderSection(
    section: 'requests' | 'corporate',
    companyId: string,
    operation: ProcessDocumentOperation,
    actor: DocumentActor,
    transaction?: TransactionContext,
  ) {
    return this.sectionAccess.allows(section, companyId, operation, actor, undefined, undefined, transaction);
  }

  async assertDraftAccess(operation: ProcessDocumentOperation, actor: DocumentActor, companyId: string | null = null) {
    // В своём черновике можно убрать файл и без права удаления сохранённых документов.
    if (companyId) await this.assertCompanyExists(companyId);
    await this.sectionAccess.assert('ved', companyId, operation, actor, {
      ...defaultDocumentSectionRights('ved'),
      delete: true,
    });
  }

  async assertCompanyExists(companyId: string, transaction?: TransactionContext) {
    const company = await this.plugin.db.getRepository('our_companies').findOne({
      filterByTk: companyId,
      fields: ['id'],
      transaction: transaction as Transaction | undefined,
    });
    if (!company) throw new ProcessDocumentsError('OWNER_NOT_FOUND', 'Компания не найдена.');
  }

  async assertRunAccess(
    runId: string,
    operation: ProcessDocumentOperation,
    actor: DocumentActor,
    companyId: string | null,
    transaction?: TransactionContext,
  ) {
    const run = await this.plugin.db.getRepository('transport_runs').findOne({
      filterByTk: runId,
      appends: ['shipments.company_id'],
      transaction: transaction as Transaction | undefined,
    });
    const companies = this.runCompanies(run?.get('shipments'));
    if (!run || (companyId && !companies.has(companyId))) {
      throw new ProcessDocumentsError(
        'OWNER_NOT_FOUND',
        companyId ? 'ТС не относится к этой компании.' : 'ТС не найдено.',
      );
    }
    if (actor.isRoot) return;
    if (operation === 'read' && companyId) {
      await this.sectionAccess.assertVed({ runId }, companyId, operation, actor, transaction);
      return;
    }
    if (!companies.size) {
      if (!(await this.canAccess('transport_runs', runId, this.actionFor(operation), actor, transaction))) {
        throw new ProcessDocumentsError('DOCUMENT_ACCESS_DENIED', 'Нет доступа к ТС без компании.');
      }
      await this.sectionAccess.assertVed({ runId }, null, operation, actor, transaction);
      return;
    }
    if (operation === 'read') {
      for (const company of companies) {
        if (await this.sectionAccess.allowsVed({ runId }, company, operation, actor, transaction)) return;
      }
      throw new ProcessDocumentsError('DOCUMENT_ACCESS_DENIED', 'Нет доступа к документам ТС.');
    }
    await allowedActors(actorsByRole(actor), async (candidate) => {
      for (const company of companies)
        await this.sectionAccess.assertVed({ runId }, company, operation, candidate, transaction);
    });
  }

  async assertAttachmentSection(
    section: 'corporate' | 'permits' | 'contracts',
    id: string,
    operation: ProcessDocumentOperation,
    actor: DocumentActor,
    transaction?: TransactionContext,
  ) {
    if (actor.isRoot) return;
    if (section === 'contracts') {
      const contract = await this.contractPolicy(id, transaction);
      await allowedActors(actorsByRole(actor), async (candidate) => {
        for (const company of contract.companies.length ? contract.companies : [null]) {
          await this.sectionAccess.assert(contract.section, company, operation, candidate, undefined, transaction);
        }
      });
      return;
    }
    if (section === 'permits') {
      const permit = await this.permitPolicy(id, transaction);
      return this.sectionAccess.assert(permit.section, permit.companyId, operation, actor, undefined, transaction);
    }
    await this.sectionAccess.assert('corporate', id, operation, actor, undefined, transaction);
  }

  async assertPermitUpload(id: string, actor: DocumentActor, transaction: TransactionContext) {
    if (!(await this.canAccess('permit_documents', id, 'update', actor, transaction, 'documents'))) {
      throw new ProcessDocumentsError(
        'DOCUMENT_ACCESS_DENIED',
        'Нет права добавлять вложения к разрешительному документу.',
      );
    }
    await this.assertAttachmentSection('permits', id, 'write', actor, transaction);
  }

  async assertContractUpload(id: string, actor: DocumentActor, transaction: TransactionContext) {
    if (!(await this.canAccess('contracts', id, 'update', actor, transaction, 'documents'))) {
      throw new ProcessDocumentsError('DOCUMENT_ACCESS_DENIED', 'Нет права добавлять основной документ контракта.');
    }
    await this.assertAttachmentSection('contracts', id, 'write', actor, transaction);
  }

  async attachmentPermissions(section: 'corporate' | 'permits' | 'contracts', id: string, actor: DocumentActor) {
    const resource =
      section === 'corporate' ? 'our_companies' : section === 'contracts' ? 'contracts' : 'permit_documents';
    if (!(await this.canAccess(resource, id, 'get', actor))) {
      throw new ProcessDocumentsError('DOCUMENT_ACCESS_DENIED', 'Нет доступа к документам этой записи.');
    }
    if (!(await this.permissionFilter(resource, 'get', actor, 'documents'))) {
      return { canRead: false, canWrite: false, canDownload: false, canDelete: false };
    }
    const contract = section === 'contracts' ? await this.contractPolicy(id) : null;
    const permit = section === 'permits' ? await this.permitPolicy(id) : null;
    const companies = contract?.companies ?? [permit?.companyId ?? (section === 'corporate' ? id : null)];
    const can = async (operation: ProcessDocumentOperation) => {
      for (const candidate of actorsByRole(actor)) {
        const granted = await Promise.all(
          (companies.length ? companies : [null]).map((company) =>
            this.sectionAccess.allows(contract?.section ?? permit?.section ?? section, company, operation, candidate),
          ),
        );
        if (granted.every(Boolean)) return true;
      }
      return false;
    };
    const [canRead, canWrite, canDelete, canDownload] = await Promise.all([
      can('read'),
      can('write'),
      can('delete'),
      can('download'),
    ]);
    return { canRead, canWrite, canDelete, canDownload };
  }

  async assertAttachmentRead(
    section: 'corporate' | 'permits' | 'contracts',
    id: string,
    actor: DocumentActor,
    transaction?: TransactionContext,
  ) {
    const resource =
      section === 'corporate' ? 'our_companies' : section === 'contracts' ? 'contracts' : 'permit_documents';
    if (!(await this.canAccess(resource, id, 'get', actor, transaction, 'documents'))) {
      throw new ProcessDocumentsError('DOCUMENT_ACCESS_DENIED', 'Нет доступа к документам этой записи.');
    }
    await this.assertAttachmentSection(section, id, 'read', actor, transaction);
  }

  async attachmentDownloadAllowed(section: 'corporate' | 'permits' | 'contracts', id: string, actor: DocumentActor) {
    try {
      await this.assertAttachmentSection(section, id, 'download', actor);
      return true;
    } catch (error) {
      if (error instanceof ProcessDocumentsError && error.code === 'DOCUMENT_ACCESS_DENIED') return false;
      throw error;
    }
  }

  async contractPolicy(id: string, transaction?: TransactionContext) {
    const contract = await this.plugin.db.getRepository('contracts').findOne({
      filterByTk: id,
      fields: ['id', 'is_active'],
      appends: ['importers.id'],
      transaction: transaction as Transaction | undefined,
    });
    if (!contract) throw new ProcessDocumentsError('OWNER_NOT_FOUND', 'Контракт не найден.');
    const { importers, is_active } = contract.get({ plain: true });
    const companies: string[] = (importers ?? []).flatMap((company: { id: unknown }) => {
      const companyId = documentRecordId(company.id);
      return companyId ? [companyId] : [];
    });
    return { companies, section: contractStatusSection(is_active === true) };
  }

  async permitCatalogSection(
    companyId: string,
    permitId: string,
    actor: DocumentActor,
    transaction?: TransactionContext,
  ) {
    await this.assertCompanyAccess({ mode: 'company', companyId, companyArea: 'permits' }, 'read', actor, transaction);
    const permit = await this.permitPolicy(permitId, transaction);
    if (permit.companyId !== companyId)
      throw new ProcessDocumentsError('OWNER_NOT_FOUND', 'Разрешительный документ не найден в компании.');
    await this.sectionAccess.assert(permit.section, companyId, 'read', actor, undefined, transaction);
    return permit.section;
  }

  private async permitPolicy(id: string, transaction?: TransactionContext) {
    const record = await this.plugin.db.getRepository('permit_documents').findOne({
      filterByTk: id,
      fields: ['company_id', ...permitWorkspaceFields(this.plugin.db)],
      transaction: transaction as Transaction | undefined,
    });
    if (!record) throw new ProcessDocumentsError('OWNER_NOT_FOUND', 'Разрешительный документ не найден.');
    return {
      companyId: this.companyKey(record.get('company_id')),
      section: permitSection(record.get('workspace_section'), record.get('status')),
    };
  }

  private runCompanies(shipments: unknown) {
    const companies = new Set<string>();
    for (const shipment of Array.isArray(shipments) ? shipments : []) {
      const id = this.companyKey(shipment?.company_id);
      if (id) companies.add(id);
    }
    return companies;
  }

  private companyKey(value: unknown): string | null {
    return typeof value === 'string' || typeof value === 'number' ? String(value) : null;
  }
  // The catalogue already checked the global ВЭД rule. Apply the same record filter
  // as canAccess in one query per kind, even when many records have no company.
  async readableOrphans(kind: 'run' | 'shipment', ids: string[], actor: DocumentActor): Promise<string[]> {
    if (!ids.length || actor.isRoot) return ids;
    const resource = kind === 'run' ? 'transport_runs' : SHIPMENTS_COLLECTION;
    const filter = await this.permissionFilter(resource, 'get', actor);
    if (filter === null) return [];
    if (!Object.keys(filter).length) return ids;
    const rows: Model[] = await this.plugin.db.getRepository(resource).find({
      fields: ['id'],
      filter: { $and: [{ id: { $in: ids } }, filter] },
    });
    return rows.map((row) => String(row.get('id')));
  }

  private async canAccess(
    resource: string,
    id: string,
    action: string,
    actor: DocumentActor,
    transaction?: TransactionContext,
    field?: string,
  ): Promise<boolean> {
    const filter = await this.permissionFilter(resource, action, actor, field, id, transaction);
    if (filter === null) return false;
    if (!Object.keys(filter).length) return true;
    return !!(await this.plugin.db
      .getRepository(resource)
      .findOne({ filter: { $and: [{ id }, filter] }, transaction: transaction as Transaction | undefined }));
  }

  async permissionFilter(
    resource: string,
    action: string,
    actor: DocumentActor,
    field?: string,
    id?: string,
    transaction?: TransactionContext,
  ): Promise<Filter | null> {
    if (actor.isRoot) return {};
    const context = actor.authorizationContext as NocoBaseAuthorizationContext;
    const creating =
      action === 'update' &&
      id !== undefined &&
      actor.creatingOwner?.resource === resource &&
      actor.creatingOwner.recordId === id;
    const permission = context.can?.({ resource, action: creating ? 'create' : action });
    if (!permission) return null;
    const { fields, appends, whitelist, blacklist } = permission.params ?? {};
    if (field) {
      const [base] = field.split('.');
      if ((whitelist && !whitelist.includes(base)) || blacklist?.includes(base)) return null;
      if (action === 'get' || action === 'list') {
        const association = this.plugin.db.getCollection?.(resource)?.getField(base) instanceof RelationField;
        const allowed = association || field.includes('.') ? appends : fields;
        if (allowed && !allowed.some((path) => path.split('.')[0] === base)) return null;
      }
    }
    const rawFilter = permission.params?.filter;
    if (!rawFilter) return {};

    const db = context.db || this.plugin.db;
    const currentUser = context.state?.currentUser;
    return (
      (await parseJsonTemplate(rawFilter, {
        state: context.state,
        timezone: context.get('x-timezone'),
        // The native provider always obtains a separate connection for $user fields.
        userProvider: transaction
          ? async ({ fields }) => {
              const names = fields.filter((field) => field && db.getFieldByPath('users.' + field));
              if (!currentUser || !names.length) return;
              return db.getRepository('users').findOne({
                filterByTk: currentUser.id,
                fields: names,
                transaction: transaction as Transaction,
              });
            }
          : createUserProvider({ db, currentUser }),
      })) ?? rawFilter
    );
  }

  private actionFor(operation: ProcessDocumentOperation): 'get' | 'update' {
    // Удаление файла требует просмотра записи, а право удаления берётся из правил документов.
    return operation === 'read' || operation === 'download' || operation === 'delete' ? 'get' : 'update';
  }
}
