/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Context, Next } from '@nocobase/actions';
import { documentRoles } from '../documentRoles';
import type { Transaction } from '@nocobase/database';
import type { Plugin } from '@nocobase/server';
import { koaMulter as multer } from '@nocobase/utils';
import { InvalidUploadError, processDocumentUpload } from '@log-company/plugin-file-storage';
import {
  FORM_DOCUMENT_DRAFT_HEADER,
  FORM_DOCUMENT_REMOVALS_HEADER,
  FORM_DOCUMENT_DRAFT_PENDING,
  MAX_DOCUMENT_UPLOAD_ENTRIES,
  documentRecordId,
  isDocumentDeletionVersion,
  isDocumentFormResource,
  supportsFormFolderTarget,
  supportsFormFolderUploads,
} from '../../../contracts/processDocuments';
import type { FormDocumentSaveTarget } from '../../../contracts/processDocuments';
import type { DocumentActor } from '../../application/ports/ProcessDocumentsRepository';
import type { ApplicationLogger } from '../../application/ports/DocumentStorage';
import type { FormDocumentReceipts } from '../../application/ports/FormDocumentReceipts';
import type { DocumentScopeService, FormRemovalContext } from '../../application/DocumentScopeService';
import { FormDocumentChanges } from '../../application/FormDocumentChanges';
import type { PublishFormDocuments } from '../../application/PublishFormDocuments';
import { inspectDocumentUploads, type UploadedFile } from './documentUploads';
import { assertSafeUploadName } from '../../domain/documents/DocumentName';
import { ProcessDocumentsError } from '../../domain/documents/DocumentErrors';
import type { TemporaryDocumentDrafts } from '../../infrastructure/storage/TemporaryDocumentDrafts';
import {
  documentUploadFieldBytes,
  documentUploadRequestBytes,
  parseUploadedEmptyFolders,
} from './UploadedDocumentName';

const RESOURCE = 'processDocumentDrafts';
const tokenPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
type UploadContext = Context & { files?: UploadedFile[] };
type FormDraftBatch = ReturnType<TemporaryDocumentDrafts['acquire']>;
const captureWorkspaceShipment = Symbol('captureWorkspaceShipment');
const permitDraft = Symbol.for('log-company.permit-documents.verified-draft');
type WorkspaceDraftContext = Context & { [captureWorkspaceShipment]?: (tokens: unknown[], id: string) => void };

const workspaceShipmentDraftField = '_workspaceShipmentDocuments';

function shipmentDraftTokens(row: unknown): unknown {
  return row && typeof row === 'object' && workspaceShipmentDraftField in row
    ? row[workspaceShipmentDraftField]
    : undefined;
}

function formRemovals(header: string, form: FormDocumentSaveTarget) {
  if (!header) return [];
  const [collection, id, ...entries] = header.split(',');
  if (
    !isDocumentFormResource(collection) ||
    collection !== form.resource ||
    id !== form.recordId ||
    !entries.length ||
    entries.length > MAX_DOCUMENT_UPLOAD_ENTRIES
  )
    throw new ProcessDocumentsError('INVALID_DOCUMENT_SCOPE', 'Не удалось определить карточку для удаления вложений.');
  const scoped = supportsFormFolderTarget(collection);
  const unique = [...new Set(entries)];
  if (!scoped) unique.sort();
  return unique.map((entry) => {
    const [field, attachmentId, deletionVersion, ...extra] = entry.split(':');
    if (
      extra.length ||
      (deletionVersion !== undefined && (!scoped || !isDocumentDeletionVersion(deletionVersion))) ||
      !/^[a-zA-Z_][a-zA-Z0-9_]{0,127}$/.test(field) ||
      !documentRecordId(attachmentId) ||
      (scoped && field !== 'file' && field !== 'folder') ||
      (collection === 'permit_documents' && field !== 'documents')
    ) {
      throw new ProcessDocumentsError('INVALID_DOCUMENT_SCOPE', 'Не удалось определить удаляемое вложение.');
    }
    if (scoped && !deletionVersion) {
      throw new ProcessDocumentsError('DOCUMENT_ACCESS_CONFLICT', 'Откройте карточку заново и подтвердите удаление.');
    }
    return { collection, recordId: id, field, attachmentId, ...(deletionVersion && { deletionVersion }) };
  });
}

type CommitDraft = (recordId: string, transaction: Transaction) => Promise<void>;

export class FormDocumentDraftsController {
  private readonly workspaceCommits = new WeakMap<Context, CommitDraft>();
  private readonly commits = new WeakMap<Context, CommitDraft>();
  private readonly hooked = new Set<string>();

  constructor(
    private readonly plugin: Plugin,
    private readonly drafts: TemporaryDocumentDrafts,
    private readonly publish: PublishFormDocuments,
    private readonly scopes: DocumentScopeService,
    private readonly receipts: FormDocumentReceipts,
    private readonly checkRecordUpload: (form: FormDocumentSaveTarget, actor: DocumentActor) => Promise<void>,
    private readonly removeDocument: (
      target: ReturnType<typeof formRemovals>[number],
      actor: DocumentActor,
      transaction: Transaction,
      recordChange: FormRemovalContext['recordChange'],
    ) => Promise<void>,
    private readonly logger: ApplicationLogger,
  ) {}

  register(): void {
    this.plugin.app.resourceManager.define({
      name: RESOURCE,
      actions: {
        stage: this.stage,
        discard: this.discard,
        editFile: this.editFile,
        shipmentPermissions: this.shipmentPermissions,
      },
    });
    this.plugin.app.acl.allow(RESOURCE, ['stage', 'discard', 'editFile', 'shipmentPermissions'], 'loggedIn');
    this.plugin.db.on(
      'shipments.afterCreate',
      (
        shipment: { get(key: string): unknown },
        options: { context?: WorkspaceDraftContext; inputValues?: unknown },
      ) => {
        const tokens = shipmentDraftTokens(options.inputValues);
        const id = documentRecordId(shipment.get('id'));
        if (id && Array.isArray(tokens) && tokens.length) options.context?.[captureWorkspaceShipment]?.(tokens, id);
      },
    );
    this.plugin.app.resourceManager.use(
      (context, next) => this.publishWorkspaceShipmentDrafts(context as Context, next),
      {
        tag: 'publish-form-documents',
        after: 'acl',
      },
    );
  }

  private readonly shipmentPermissions = async (context: Context, next: Next) => {
    this.assertPost(context);
    await this.handle(context, async (actor) => {
      const resource = context.query.resource === 'transport_runs' ? 'transport_runs' : 'shipments';
      const form = this.form(context, resource, context.query.recordId ?? null);
      const companyId = this.shipmentCompany(context, form);
      const action = form.recordId ? 'update' : 'create';
      const can = async (operation: 'read' | 'write') => {
        try {
          if (resource === 'transport_runs')
            await this.scopes.assertRunFormAccess(form.recordId, null, operation, actor);
          else await this.scopes.assertShipmentFormAccess(form.recordId, companyId, null, operation, actor);
          return true;
        } catch (error) {
          if (error instanceof ProcessDocumentsError && /_(ACCESS_DENIED|NOT_FOUND)$/.test(error.code)) return false;
          throw error;
        }
      };
      const canRead = (form.recordId !== null || !!context.can?.({ resource, action })) && (await can('read'));
      const canWrite = canRead && !!context.can?.({ resource, action }) && (await can('write'));
      context.body = { canRead, canWrite };
      await next();
    });
  };

  private shipmentCompany(context: Context, form: FormDocumentSaveTarget): string | null {
    if (form.resource !== 'shipments' || form.recordId || context.query.companyId === undefined) return null;
    const companyId = documentRecordId(context.query.companyId);
    if (!companyId) throw new ProcessDocumentsError('INVALID_DOCUMENT_SCOPE', 'Не удалось определить компанию.');
    return companyId;
  }

  private readonly stage = async (context: UploadContext, next: Next) => {
    this.assertPost(context);
    await this.handle(context, async (actor) => {
      const { resource, recordId, folderId } = context.query;
      const form = this.form(context, resource, recordId ?? null);
      const supportsFolders = supportsFormFolderUploads(form.resource);
      if (
        folderId !== undefined &&
        (!supportsFormFolderTarget(form.resource) ||
          !form.recordId ||
          typeof folderId !== 'string' ||
          !/^[\w-]{1,128}$/.test(folderId))
      ) {
        throw new ProcessDocumentsError('INVALID_DOCUMENT_SCOPE', 'Не удалось определить папку записи.');
      }
      if (!context.can?.({ resource: form.resource, action: form.recordId === null ? 'create' : 'update' })) {
        context.throw(403, 'Нет права сохранять эту форму.');
      }
      if (form.recordId && !supportsFolders) await this.checkRecordUpload(form, actor);
      if (form.resource === 'our_companies' && form.recordId && typeof folderId === 'string') {
        await this.scopes.assertCompanyFormAccess(form.recordId, folderId, actor);
      }
      if (form.resource === 'shipments') {
        await this.scopes.assertShipmentFormAccess(
          form.recordId,
          this.shipmentCompany(context, form),
          typeof folderId === 'string' ? folderId : null,
          'write',
          actor,
        );
      }
      if (form.resource === 'transport_runs') {
        await this.scopes.assertRunFormAccess(
          form.recordId,
          typeof folderId === 'string' ? folderId : null,
          'write',
          actor,
        );
      }
      if (context.request.length == null || context.request.length > documentUploadRequestBytes) {
        context.throw(413, 'Размер запроса загрузки неизвестен или превышает допустимый.');
      }
      const policy =
        form.resource === 'permit_documents'
          ? { ...processDocumentUpload, allowNativeFormats: true }
          : processDocumentUpload;
      context.body = await this.drafts.stage(
        actor.userId,
        form,
        async (directory) => {
          const receive = multer({
            dest: directory,
            preservePath: true,
            limits: {
              files: processDocumentUpload.maxFiles,
              fileSize: policy.maxFileBytes + 1,
              fields: supportsFolders ? 2 : 1,
              fieldSize: documentUploadFieldBytes,
            },
          }).array('files');
          await receive(context, async () => undefined);
          const files = context.files ?? [];
          const body = context.request.body;
          const emptyFolders = parseUploadedEmptyFolders(
            body && typeof body === 'object' && 'emptyFolders' in body ? body.emptyFolders : undefined,
          );
          emptyFolders?.forEach(assertSafeUploadName);
          const verified = await inspectDocumentUploads(
            files,
            body && typeof body === 'object' && 'filePaths' in body ? body.filePaths : undefined,
            policy,
            assertSafeUploadName,
          );
          return { files: verified, emptyFolders };
        },
        typeof folderId === 'string' ? folderId : undefined,
      );
      await next();
    });
  };

  private readonly discard = async (context: Context, next: Next) => {
    this.assertPost(context);
    await this.handle(context, async (actor) => {
      const body = context.request.body;
      const tokens = body && typeof body === 'object' && 'tokens' in body ? body.tokens : undefined;
      await this.drafts.discard(this.tokens(tokens), actor.userId);
      context.body = true;
      await next();
    });
  };

  private readonly editFile = async (context: Context, next: Next) => {
    this.assertPost(context);
    await this.handle(context, async (actor) => {
      const body = context.request.body;
      if (!body || typeof body !== 'object' || !('token' in body) || !('fileId' in body) || !('title' in body)) {
        return context.throw(400, 'Не удалось определить временный файл.');
      }
      const { token, fileId, title } = body;
      if (
        typeof token !== 'string' ||
        !tokenPattern.test(token) ||
        typeof fileId !== 'string' ||
        !tokenPattern.test(fileId) ||
        (title !== null && (typeof title !== 'string' || title.length > 200))
      ) {
        return context.throw(400, 'Недопустимые параметры временного файла.');
      }
      context.body = {
        batch: await this.drafts.editFile(actor.userId, token, fileId, typeof title === 'string' ? title : null),
      };
      await next();
    });
  };

  private async publishWorkspaceShipmentDrafts(context: WorkspaceDraftContext, next: Next): Promise<void> {
    const action = context.action;
    const values: unknown = action?.params?.values;
    if (action?.resourceName !== 'transport_runs' || !['create', 'update'].includes(action.actionName))
      return this.publishOnSave(context, next);
    const multiple = Array.isArray(values);
    if (
      multiple &&
      (action.actionName !== 'create' || action.sourceId != null || String(action.params.workspaceUnified) !== 'true')
    )
      return this.publishOnSave(context, next);
    const runs: unknown[] = multiple ? values : [values];
    const draftRows: Array<{ index: number; resource: 'transport_runs' | 'shipments'; rawTokens: unknown }> = [];
    for (const [index, run] of runs.entries()) {
      if (!run || typeof run !== 'object') continue;
      if (multiple && '_workspaceRunDocuments' in run)
        draftRows.push({ index, resource: 'transport_runs', rawTokens: run._workspaceRunDocuments });
      if ('shipments' in run && Array.isArray(run.shipments)) {
        for (const rawTokens of run.shipments.map(shipmentDraftTokens)) {
          if (rawTokens !== undefined && (!Array.isArray(rawTokens) || rawTokens.length))
            draftRows.push({ index, resource: 'shipments', rawTokens });
        }
      }
    }
    if (!draftRows.length) return this.publishOnSave(context, next);

    await this.handle(context, async (actor) => {
      const ids = new Map<string, string>();
      const batches: Array<{
        index: number;
        resource: 'transport_runs' | 'shipments';
        key: string;
        batch: FormDraftBatch;
      }> = [];
      let runIndex = 0;
      const changes = new FormDocumentChanges(this.receipts, this.logger);
      let saved = false;
      context[captureWorkspaceShipment] = (tokens, id) => ids.set(this.tokens(tokens).join(','), id);
      try {
        for (const { index, resource, rawTokens } of draftRows) {
          if (Array.isArray(rawTokens) && rawTokens.includes(FORM_DOCUMENT_DRAFT_PENDING)) {
            context.throw(409, 'Дождитесь загрузки документов и сохраните ТС снова.');
          }
          const tokens = this.tokens(rawTokens);
          const batch = this.drafts.acquire(tokens, actor.userId, { resource, recordId: null });
          batches.push({ index, resource, key: tokens.join(','), batch });
        }
        this.ensureHook('transport_runs');
        this.workspaceCommits.set(context, async (runId, transaction) => {
          // NocoBase createMany saves rows in request order inside one transaction.
          const current = batches.filter((item) => item.index === runIndex);
          runIndex += 1;
          if (!current.length) return;
          await changes.watch(transaction);
          await this.receipts.claim(
            current.flatMap(({ batch }) => batch.receipts),
            transaction,
          );
          for (const { resource, key, batch } of current) {
            const id = resource === 'transport_runs' ? runId : ids.get(key);
            if (!id)
              throw new ProcessDocumentsError('FORM_DRAFT_BUSY', 'Не удалось сохранить черновик вместе с поставкой.');
            for (const destination of batch.destinations) {
              await this.publish.execute(
                {
                  resource,
                  recordId: id,
                  ...destination,
                  actor: { ...actor, creatingOwner: { resource, recordId: id } },
                },
                { transaction, onRollback: changes.onRollback },
              );
            }
          }
        });
        if (multiple) await next();
        else await this.publishOnSave(context, next, changes);
      } finally {
        this.workspaceCommits.delete(context);
        delete context[captureWorkspaceShipment];
        saved = await this.finishSave(
          context,
          changes,
          batches.map(({ batch }) => batch),
        );
      }
      if ((!saved || runIndex !== runs.length) && context.status < 400)
        context.throw(409, 'Не удалось сохранить черновики документов.');
    });
  }

  private async publishOnSave(context: Context, next: Next, workspaceChanges?: FormDocumentChanges): Promise<void> {
    const header = context.get(FORM_DOCUMENT_DRAFT_HEADER);
    const removalHeader = context.get(FORM_DOCUMENT_REMOVALS_HEADER);
    const action = context.action;
    if ((!header && !removalHeader) || !action || !['create', 'update'].includes(action.actionName)) return next();

    await this.handle(context, async (actor) => {
      if (header === FORM_DOCUMENT_DRAFT_PENDING)
        context.throw(409, 'Дождитесь загрузки файлов и сохраните форму снова.');
      const form = this.form(
        context,
        action.resourceName,
        action.actionName === 'create' ? null : action.params.filterByTk,
      );
      if (Array.isArray(action.params.values) || action.sourceId != null) {
        context.throw(400, 'Загрузка поддерживается только при сохранении одной записи.');
      }
      const removals = formRemovals(removalHeader, form);
      const batch = header ? this.drafts.acquire(this.tokens(header.split(',')), actor.userId, form) : undefined;
      const state = context.state as { [permitDraft]?: string | null };
      this.ensureHook(form.resource);
      const changes = workspaceChanges ?? new FormDocumentChanges(this.receipts, this.logger);
      let saved = false;
      let published = false;
      this.commits.set(context, async (recordId, transaction) => {
        if (published || (form.recordId !== null && form.recordId !== recordId))
          throw new ProcessDocumentsError('FORM_DRAFT_BUSY', 'Загрузка поддерживается для одной записи.');
        published = true;
        await changes.watch(transaction);
        if (batch) await this.receipts.claim(batch.receipts, transaction);
        for (const file of removals) await this.removeDocument(file, actor, transaction, changes.recordChange);
        for (const destination of batch?.destinations ?? []) {
          await this.publish.execute(
            {
              resource: form.resource,
              recordId,
              ...destination,
              actor:
                form.recordId === null ? { ...actor, creatingOwner: { resource: form.resource, recordId } } : actor,
            },
            { transaction, onRollback: changes.onRollback },
          );
        }
      });
      try {
        if (form.resource === 'permit_documents' && batch?.destinations.some(({ files }) => files.length > 0)) {
          state[permitDraft] = form.recordId;
        }
        await next();
      } finally {
        delete state[permitDraft];
        this.commits.delete(context);
        saved = await this.finishSave(context, changes, batch ? [batch] : []);
      }
      if ((!published || !saved) && context.status < 400)
        context.throw(409, 'Файлы не сохранены. Проверьте, что блок подключён к штатной форме одной записи.');
    });
  }

  private async finishSave(context: Context, changes: FormDocumentChanges, batches: FormDraftBatch[]) {
    const status = await changes.finish();
    const saved = status === 'committed';
    await Promise.all(batches.map((batch) => batch.release(saved)));
    if (status === 'unknown')
      context.throw(
        503,
        'Не удалось подтвердить сохранение документов. Проверьте карточку и обратитесь к администратору.',
      );
    return saved;
  }

  private ensureHook(resource: string): void {
    if (this.hooked.has(resource)) return;
    this.hooked.add(resource);
    const publish = async (
      record: { get(key: string): unknown },
      options: {
        context?: Context;
        transaction?: Transaction;
      },
    ) => {
      if (!options.context) return;
      const commit = this.commits.get(options.context);
      const workspaceCommit = resource === 'transport_runs' ? this.workspaceCommits.get(options.context) : undefined;
      if (!commit && !workspaceCommit) return;
      const id = documentRecordId(record.get('id'));
      if (!options.transaction || !id) {
        throw new ProcessDocumentsError('FORM_DRAFT_BUSY', 'Не удалось сохранить файлы вместе с записью.');
      }
      await workspaceCommit?.(id, options.transaction);
      await commit?.(id, options.transaction);
    };
    if (resource === 'permit_documents') {
      // The permit plugin checks the actual links in afterSaveWithAssociations.
      this.plugin.db.on(`${resource}.afterCreateWithAssociations`, publish);
      this.plugin.db.on(`${resource}.afterUpdateWithAssociations`, publish);
    } else {
      this.plugin.db.on(`${resource}.afterSaveWithAssociations`, publish);
    }
  }

  private form(context: Context, resource: unknown, recordId: unknown): FormDocumentSaveTarget {
    if (
      !isDocumentFormResource(resource) ||
      !this.plugin.db.getCollection(resource) ||
      (context.get('X-Data-Source') || 'main') !== 'main'
    )
      throw new ProcessDocumentsError('INVALID_DOCUMENT_SCOPE', 'Не найдена форма основного источника данных.');
    const id = recordId === null ? null : documentRecordId(recordId);
    if (id === undefined) throw new ProcessDocumentsError('INVALID_DOCUMENT_SCOPE', 'Не найдена сохраняемая запись.');
    return { resource, recordId: id };
  }

  private tokens(value: unknown): string[] {
    if (
      !Array.isArray(value) ||
      !value.length ||
      value.length > processDocumentUpload.maxFiles ||
      !value.every((token): token is string => typeof token === 'string' && tokenPattern.test(token))
    ) {
      throw new ProcessDocumentsError('INVALID_DRAFT_TOKEN', 'Неверный черновик документов.');
    }
    return [...new Set(value)];
  }

  private assertPost(context: Context) {
    if (context.method !== 'POST') context.throw(405);
  }

  private async handle(context: Context, run: (actor: DocumentActor & { userId: string }) => Promise<void>) {
    const userId = context.state.currentUser?.id;
    if (userId == null) context.throw(401, 'Войдите в систему.');
    const roles = documentRoles(context.state);
    try {
      await run({ userId: String(userId), isRoot: roles.includes('root'), roles, authorizationContext: context });
    } catch (error) {
      if (error instanceof InvalidUploadError) context.throw(400, error.message);
      if (error instanceof ProcessDocumentsError) {
        const status = error.code.endsWith('_ACCESS_DENIED')
          ? 403
          : error.code.endsWith('_NOT_FOUND')
            ? 404
            : error.code === 'FORM_DRAFT_BUSY' ||
                error.code === 'FORM_DRAFT_EXPIRED' ||
                error.code === 'DOCUMENT_NAME_CONFLICT' ||
                error.code === 'DOCUMENT_ACCESS_CONFLICT'
              ? 409
              : error.code === 'STORAGE_UPLOAD_FAILED' || error.code === 'DOCUMENT_SHARE_UNAVAILABLE'
                ? 503
                : 400;
        context.throw(status, error.message);
      }
      if (error instanceof Error && 'code' in error && String(error.code).startsWith('LIMIT_')) {
        context.throw(413, 'Превышен лимит размера или количества файлов.');
      }
      throw error;
    }
  }
}
