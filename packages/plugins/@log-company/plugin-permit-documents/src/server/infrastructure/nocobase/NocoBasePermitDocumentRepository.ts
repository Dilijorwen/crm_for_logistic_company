/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Transaction } from 'sequelize';
import type { Filter } from '@nocobase/database';
import type { Plugin } from '@nocobase/server';
import type {
  ApplySyncResult,
  PermitDocumentIdentity,
  PermitDocumentRepository,
  PermitDocumentSnapshot,
  TechnicalRegulationCandidate,
  TechnicalRegulationRecord,
  TransactionContext,
} from '../../application/ports/PermitDocumentRepository';
import {
  isPermitDocumentStatus,
  isPermitDocumentSyncStatus,
  isPermitDocumentType,
  type PermitDocumentStatus,
  toCalendarDate,
} from '../../domain/permit-document/PermitDocumentPolicy';
import {
  type ManualPermitDocumentWorkspaceSection,
  type PermitDocumentWorkspaceSection,
  permitDocumentWorkspaceSection,
} from '../../domain/permit-document/PermitDocumentWorkspacePolicy';
import type { RegistryDocument, RegistryDocumentStatus } from '../../domain/permit-document/RegistryDocument';
import { NocoBaseTechnicalRegulations } from './NocoBaseTechnicalRegulations';

interface PermitDocumentRow {
  id: string | number | bigint;
  title: string;
  document_type: unknown;
  external_id: string | null;
  sync_status: unknown;
  status: unknown;
  last_checked_at: Date | string | null;
  category: 'ordinary' | 'rented' | 'voluntary';
}

interface LockedPermitDocumentRow {
  id: string | number | bigint;
  title: string;
  document_type: string;
  external_id: string | null;
  category: string;
  status: PermitDocumentStatus | null;
  valid_until: string | Date | null;
  workspace_section: PermitDocumentWorkspaceSection;
  workspace_manual: boolean;
}

export const PERMIT_DOCUMENT_WORKSPACE_STATUS_CHANGED = 'permit_documents.workspaceStatusChanged';

export interface PermitDocumentWorkspaceStatusChanged {
  documentId: string;
  title: string;
  previousStatus: PermitDocumentStatus;
  status: PermitDocumentStatus;
  previousSection: PermitDocumentWorkspaceSection;
  section: PermitDocumentWorkspaceSection;
  validUntil: string | null;
  checkedAt: Date;
  transaction: Transaction;
}

interface IdentifierRow {
  id: string | number | bigint;
}

export class NocoBasePermitDocumentRepository implements PermitDocumentRepository {
  private readonly regulations: NocoBaseTechnicalRegulations;

  constructor(private readonly plugin: Plugin) {
    this.regulations = new NocoBaseTechnicalRegulations(plugin);
  }

  async findById(documentId: string): Promise<PermitDocumentSnapshot | null> {
    const [rows] = (await this.plugin.db.sequelize.query(
      `select id, title, document_type, external_id, sync_status, status, last_checked_at, category
       from permit_documents where id = :documentId limit 1`,
      { replacements: { documentId } },
    )) as unknown as [PermitDocumentRow[], unknown];
    const row = rows[0];
    if (!row || !isPermitDocumentType(row.document_type) || !isPermitDocumentSyncStatus(row.sync_status)) {
      return null;
    }
    return {
      id: String(row.id),
      title: row.title,
      documentType: row.document_type,
      externalId: row.external_id,
      syncStatus: row.sync_status,
      status: isPermitDocumentStatus(row.status) ? row.status : null,
      lastCheckedAt: row.last_checked_at === null ? null : new Date(row.last_checked_at),
      category: row.category,
    };
  }

  findTechnicalRegulationsByFsaIds(fsaIds: readonly number[]): Promise<TechnicalRegulationRecord[]> {
    return this.regulations.findByFsaIds(fsaIds);
  }

  markNotFound(identity: PermitDocumentIdentity, checkedAt: Date): Promise<ApplySyncResult> {
    return this.updateIdentity(
      identity,
      {
        external_id: null,
        external_status: null,
        status: null,
        valid_from: null,
        valid_until: null,
        product_information: null,
        manufacturer_name: null,
        manufacturer_address: null,
        sync_status: 'NOT_FOUND',
        last_checked_at: checkedAt,
        last_sync_error: null,
      },
      true,
    );
  }

  markError(identity: PermitDocumentIdentity, checkedAt: Date, errorCode: string): Promise<ApplySyncResult> {
    return this.updateIdentity(identity, {
      sync_status: 'ERROR',
      last_checked_at: checkedAt,
      last_sync_error: errorCode,
    });
  }

  async applySuccess(
    identity: PermitDocumentIdentity,
    document: RegistryDocument,
    name: string,
    regulations: readonly TechnicalRegulationCandidate[],
    checkedAt: Date,
  ): Promise<ApplySyncResult> {
    return this.plugin.db.sequelize.transaction(async (transaction) => {
      const current = await this.lockIdentity(identity, transaction);
      if (current === 'MISSING' || current === 'STALE') {
        return current;
      }
      const section = this.sectionForStatus(current, document.status);
      const regulationIds = await this.regulations.resolve(regulations, transaction);
      await this.plugin.db.sequelize.query(
        `update permit_documents
         set name = :name,
             external_id = :externalId,
             external_status = :externalStatus,
             status = :status,
             workspace_section = :section,
             valid_from = :validFrom,
             valid_until = :validUntil,
             product_information = :productInformation,
             manufacturer_name = :manufacturerName,
             manufacturer_address = :manufacturerAddress,
             period_from = case when category = 'rented' then rental_from else :validFrom end,
             period_until = case when category = 'rented' then rental_until else :validUntil end,
             sync_status = 'SUCCESS',
             last_checked_at = :checkedAt,
             last_sync_error = null,
             "updatedAt" = :checkedAt
         where id = :id and title = :title and document_type = :documentType`,
        {
          replacements: {
            id: identity.id,
            title: identity.title,
            documentType: identity.documentType,
            name,
            externalId: document.externalId,
            externalStatus: document.externalStatus,
            status: document.status,
            section,
            validFrom: document.validFrom,
            validUntil: document.validUntil,
            productInformation: document.productInformation,
            manufacturerName: document.manufacturerName ?? null,
            manufacturerAddress: document.manufacturerAddress ?? null,
            checkedAt,
          },
          transaction,
        },
      );
      await this.regulations.replaceLinks(identity.id, regulationIds, transaction);
      await this.publishStatusChange(current, document.status, section, document.validUntil, checkedAt, transaction);
      return 'UPDATED';
    });
  }

  async applyStatusCheck(
    identity: PermitDocumentIdentity,
    expectedExternalId: string,
    document: RegistryDocumentStatus,
    checkedAt: Date,
  ): Promise<ApplySyncResult> {
    return this.plugin.db.sequelize.transaction(async (transaction) => {
      const current = await this.lockIdentity(identity, transaction, expectedExternalId);
      if (current === 'MISSING' || current === 'STALE') {
        return current;
      }
      const section = this.sectionForStatus(current, document.status);
      await this.plugin.db.sequelize.query(
        `update permit_documents
         set external_status = :externalStatus,
             status = :status,
             workspace_section = :section,
             sync_status = 'SUCCESS',
             last_checked_at = :checkedAt,
             last_sync_error = null,
             "updatedAt" = :checkedAt
         where id = :id`,
        {
          replacements: {
            id: identity.id,
            externalStatus: document.externalStatus,
            status: document.status,
            section,
            checkedAt,
          },
          transaction,
        },
      );
      await this.publishStatusChange(
        current,
        document.status,
        section,
        toCalendarDate(current.valid_until),
        checkedAt,
        transaction,
      );
      return 'UPDATED';
    });
  }

  async moveWorkspaceSection(
    id: string,
    section: ManualPermitDocumentWorkspaceSection,
    filter?: Filter,
  ): Promise<boolean> {
    return this.plugin.db.sequelize.transaction(async (transaction) => {
      if (!(await this.lockDocument(id, transaction))) return false;
      if (filter) {
        const permitted = await this.plugin.db.getRepository('permit_documents').findOne({
          filterByTk: id,
          filter,
          fields: ['id'],
          transaction,
        });
        if (!permitted) return false;
      }
      await this.plugin.db.sequelize.query(
        `update permit_documents set workspace_section = :section, workspace_manual = true, "updatedAt" = :updatedAt
         where id = :id and (workspace_section <> :section or not workspace_manual)`,
        { replacements: { id, section, updatedAt: new Date() }, transaction },
      );
      return true;
    });
  }

  async listPendingIds(limit: number): Promise<string[]> {
    const [rows] = (await this.plugin.db.sequelize.query(
      `select id from permit_documents where category <> 'voluntary' and sync_status = 'PENDING' order by "updatedAt" asc limit :limit`,
      { replacements: { limit } },
    )) as unknown as [IdentifierRow[], unknown];
    return rows.map((row) => String(row.id));
  }

  async listDailyFullSyncDueIds(checkedBefore: Date, limit: number): Promise<string[]> {
    const [rows] = (await this.plugin.db.sequelize.query(
      `select id
       from permit_documents
       where category <> 'voluntary' and (sync_status = 'PENDING' or (sync_status = 'ERROR' and external_id is null))
         and (status is null or status <> 'terminated')
         and (last_checked_at is null or last_checked_at <= :checkedBefore)
       order by last_checked_at asc nulls first, id asc
       limit :limit`,
      { replacements: { checkedBefore, limit } },
    )) as unknown as [IdentifierRow[], unknown];
    return rows.map((row) => String(row.id));
  }

  async listDailyStatusCheckDueIds(checkedBefore: Date, limit: number): Promise<string[]> {
    const [rows] = (await this.plugin.db.sequelize.query(
      `select id
       from permit_documents
       where category <> 'voluntary' and (sync_status = 'SUCCESS' or (sync_status = 'ERROR' and external_id is not null))
         and external_id is not null
         and (status is null or status <> 'terminated')
         and (last_checked_at is null or last_checked_at <= :checkedBefore)
       order by last_checked_at asc nulls first, id asc
       limit :limit`,
      { replacements: { checkedBefore, limit } },
    )) as unknown as [IdentifierRow[], unknown];
    return rows.map((row) => String(row.id));
  }

  async listLocalPeriods(): Promise<Array<{ id: string; category: 'rented' | 'voluntary'; until: string }>> {
    const [rows] = await this.plugin.db.sequelize.query(`select id, category,
      case when category = 'rented' then rental_until else valid_until end as until
      from permit_documents where category in ('rented', 'voluntary')`);
    return (rows as Array<{ id: string | number; category: 'rented' | 'voluntary'; until: string }>).map((row) => ({
      ...row,
      id: String(row.id),
    }));
  }

  async applyLocalState(id: string, category: 'rented' | 'voluntary', until: string, state: string): Promise<void> {
    if (category === 'rented') {
      await this.plugin.db.sequelize.query(
        `update permit_documents set rental_status = :state
         where id = :id and category = 'rented' and rental_until = :until
         and (rental_status is null or rental_status <> :state)`,
        { replacements: { id, until, state } },
      );
      return;
    }
    if (!isPermitDocumentStatus(state)) return;
    await this.plugin.db.sequelize.transaction(async (transaction) => {
      const current = await this.lockDocument(id, transaction);
      if (
        current?.category !== 'voluntary' ||
        toCalendarDate(current.valid_until) !== until ||
        current.status === state
      ) {
        return;
      }
      await this.updateVoluntaryStatus(current, state, until, transaction);
    });
  }

  async recordVoluntaryStatusChange(
    documentId: string,
    title: string,
    status: PermitDocumentStatus,
    validUntil: string | null,
    transaction: TransactionContext,
  ): Promise<void> {
    const current = await this.lockDocument(documentId, transaction as Transaction);
    if (!current || current.status === status) return;
    await this.updateVoluntaryStatus({ ...current, title }, status, validUntil, transaction as Transaction);
  }

  private async updateVoluntaryStatus(
    current: LockedPermitDocumentRow,
    status: PermitDocumentStatus,
    validUntil: string | null,
    transaction: Transaction,
  ): Promise<void> {
    const section = this.sectionForStatus(current, status);
    const checkedAt = new Date();
    await this.plugin.db.sequelize.query(
      `update permit_documents set status = :status, workspace_section = :section, "updatedAt" = :checkedAt
       where id = :id`,
      { replacements: { id: String(current.id), status, section, checkedAt }, transaction },
    );
    await this.publishStatusChange(current, status, section, validUntil, checkedAt, transaction);
  }

  async clearTechnicalRegulations(documentId: string, transaction?: TransactionContext): Promise<void> {
    await this.plugin.db.sequelize.query(`delete from document_technical_regulations where document_id = :documentId`, {
      replacements: { documentId },
      transaction: transaction as Transaction | undefined,
    });
  }

  private async updateIdentity(
    identity: PermitDocumentIdentity,
    values: Record<string, unknown>,
    clearRegulations = false,
  ): Promise<ApplySyncResult> {
    return this.plugin.db.sequelize.transaction(async (transaction) => {
      const current = await this.lockIdentity(identity, transaction);
      if (current === 'MISSING' || current === 'STALE') {
        return current;
      }
      const assignments = Object.keys(values).map((key) => `${key} = :${key}`);
      assignments.push('"updatedAt" = :updatedAt');
      await this.plugin.db.sequelize.query(`update permit_documents set ${assignments.join(', ')} where id = :id`, {
        replacements: { ...values, updatedAt: new Date(), id: identity.id },
        transaction,
      });
      if (clearRegulations) {
        await this.plugin.db.sequelize.query(
          `update permit_documents set
          period_from = case when category = 'rented' then rental_from else valid_from end,
          period_until = case when category = 'rented' then rental_until else valid_until end where id = :id`,
          { replacements: { id: identity.id }, transaction },
        );
        await this.clearTechnicalRegulations(identity.id, transaction);
      }
      return 'UPDATED';
    });
  }

  private async lockIdentity(
    identity: PermitDocumentIdentity,
    transaction: Transaction,
    expectedExternalId?: string,
  ): Promise<LockedPermitDocumentRow | 'STALE' | 'MISSING'> {
    const current = await this.lockDocument(identity.id, transaction);
    if (!current) return 'MISSING';
    const identityMatches =
      current.category !== 'voluntary' &&
      (identity.category === undefined || current.category === identity.category) &&
      current.title === identity.title &&
      current.document_type === identity.documentType;
    const externalIdMatches = expectedExternalId === undefined || current.external_id === expectedExternalId;
    return identityMatches && externalIdMatches ? current : 'STALE';
  }

  private async lockDocument(id: string, transaction: Transaction): Promise<LockedPermitDocumentRow | undefined> {
    const lock = this.plugin.db.sequelize.getDialect() === 'sqlite' ? '' : ' for update';
    const [rows] = (await this.plugin.db.sequelize.query(
      `select id, title, document_type, external_id, category, status, valid_until, workspace_section, workspace_manual
       from permit_documents where id = :id${lock}`,
      { replacements: { id }, transaction },
    )) as unknown as [LockedPermitDocumentRow[], unknown];
    return rows[0];
  }

  private sectionForStatus(
    current: LockedPermitDocumentRow,
    status: PermitDocumentStatus,
  ): PermitDocumentWorkspaceSection {
    return permitDocumentWorkspaceSection(current.workspace_section, current.workspace_manual, current.status, status);
  }

  private async publishStatusChange(
    current: LockedPermitDocumentRow,
    status: PermitDocumentStatus,
    section: PermitDocumentWorkspaceSection,
    validUntil: string | null,
    checkedAt: Date,
    transaction: Transaction,
  ): Promise<void> {
    if (!isPermitDocumentStatus(current.status) || current.status === status) return;
    const event: PermitDocumentWorkspaceStatusChanged = {
      documentId: String(current.id),
      title: current.title,
      previousStatus: current.status,
      status,
      previousSection: current.workspace_section,
      section,
      validUntil,
      checkedAt,
      transaction,
    };
    await this.plugin.db.emitAsync(PERMIT_DOCUMENT_WORKSPACE_STATUS_CHANGED, event);
  }
}
