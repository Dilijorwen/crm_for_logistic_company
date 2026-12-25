/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { ReadFolderSizes } from '../../application/ReadFolderSizes';
import type { Database, Filter } from '@nocobase/database';
import { readProcessRows } from './readProcessRows';
import { processPath } from '../../application/ProcessCatalog';
import { permitGroupSection } from '../../application/ReadPermitCatalog';
import { runCatalogTitle } from '../../../contracts/catalogFolders';
import { isCatalogCompanyVisible } from '../../../contracts/documentCatalog';
import type {
  CatalogFileLocation,
  CatalogFolder,
  CatalogItem,
  CatalogNode,
  CatalogSearchRequest,
} from '../../../contracts/documentCatalog';
import {
  companyRequestFolderTypes,
  contractAreaId,
  contractStatusSection,
  documentRecordId,
  isCompanyRequestFolder,
} from '../../../contracts/processDocuments';
import type { DocumentScopeService, ResolveDocumentScopeInput } from '../../application/DocumentScopeService';
import { sharedDocumentKey } from '../../application/ports/DocumentShare';
import type { DocumentActor } from '../../application/ports/ProcessDocumentsRepository';
import type {
  CatalogSearchCandidate,
  CatalogSearchCursor,
  CatalogSearchReader,
} from '../../application/SearchCatalogDocuments';
import { isManagedCompanyFolder, isShipmentDepartmentFolder } from '../../domain/documents/DocumentScope';
import { ProcessDocumentsError } from '../../domain/documents/DocumentErrors';
import type { NocoBaseProcessDocumentAccess } from './NocoBaseProcessDocumentAccess';
import { readPermitCatalogFolders } from './NocoBasePermitCatalog';
import { attachmentSearchName, catalogSearchTable } from './catalogSearchSql';

type Candidate = CatalogSearchCandidate & {
  folderId?: string;
  companyId?: string;
  companyArea?: ResolveDocumentScopeInput['companyArea'];
  runId?: string;
  shipmentId?: string;
};

interface CandidateRow {
  id: string;
  name: string;
  createdAt: Date | string | null;
  size: string | number | null;
  author?: string;
  system_file?: boolean;
  folder_id?: string | null;
  company_id?: string | null;
  company_area?: Candidate['companyArea'];
  transport_run_id?: string | null;
  shipment_id?: string | null;
}

type Row = Record<string, unknown>;
type ContractPath = [
  { type: 'company'; company: CatalogItem },
  { type: 'contracts'; company: CatalogItem },
  { type: 'contractStatus'; company: CatalogItem; active: boolean },
  { type: 'contract'; company: CatalogItem; contract: CatalogItem },
];

const unavailableCodes = new Set([
  'DOCUMENT_ACCESS_DENIED',
  'SHIPMENT_ACCESS_DENIED',
  'SHIPMENT_NOT_FOUND',
  'OWNER_NOT_FOUND',
  'FOLDER_NOT_FOUND',
  'CROSS_SCOPE_FOLDER',
]);

function record(value: unknown): Row {
  return typeof value === 'object' && value !== null ? (value as Row) : {};
}

function rows(value: unknown): Row[] {
  return Array.isArray(value) ? value.map(record) : [];
}

function locateFolder(
  folders: CatalogFolder[],
  includes: (folder: CatalogFolder) => boolean,
): CatalogFolder[] | undefined {
  for (const folder of folders) {
    if (includes(folder)) return [folder];
    const children = folder.children && locateFolder(folder.children, includes);
    if (children) return [folder, ...children];
  }
}

export class NocoBaseCatalogSearch implements CatalogSearchReader {
  private readonly cache = new Map<string, Promise<unknown>>();

  constructor(
    private readonly database: Database,
    private readonly scopes: DocumentScopeService,
    private readonly access: NocoBaseProcessDocumentAccess,
    private readonly actor: DocumentActor,
    private readonly request: CatalogSearchRequest,
    private readonly sizes?: Pick<ReadFolderSizes, 'listing'>,
  ) {}

  async candidates(query: string, cursor: CatalogSearchCursor | undefined, limit: number): Promise<Candidate[]> {
    const pattern = `%${query.replace(/[!%_]/g, '!$&')}%`;
    const scope = this.request.path;
    const scopedOnly =
      this.request.folderId ||
      scope.some((key) => /^(ved$|processGroup:|corporate:|customs:|unassigned:|run:|shipment:|agreements:)/.test(key));
    const nativeOnly = scope.some((key) => /^(permit:|permitGroup:)/.test(key));
    const scoped: Candidate[] = [];
    if (!nativeOnly && cursor?.source !== 'attachment') {
      if (this.request.includeFolders && (!cursor || cursor.source === 'folder')) {
        scoped.push(...(await this.searchRows('folder', cursor?.id, pattern, limit)));
      }
      if (scoped.length < limit) {
        scoped.push(
          ...(await this.searchRows(
            'scoped',
            cursor?.source === 'scoped' ? cursor.id : undefined,
            pattern,
            limit - scoped.length,
          )),
        );
      }
    }
    if (scoped.length === limit || scopedOnly) return scoped;
    if (!(await this.permitOwnerFilter()) && !this.searchesContractAttachments()) return scoped;
    const attachments = await this.searchRows(
      'attachment',
      cursor?.source === 'attachment' ? cursor.id : undefined,
      pattern,
      limit - scoped.length,
    );
    return [...scoped, ...attachments];
  }

  private async searchRows(source: Candidate['source'], after: string | undefined, pattern: string, limit: number) {
    const isFolder = source === 'folder';
    const isScoped = source !== 'attachment';
    const collection = this.database.getCollection(
      isFolder ? 'process_document_folders' : isScoped ? 'process_documents' : 'attachments',
    );
    if (!collection) return [];
    const table = catalogSearchTable(this.database, collection);
    const name = isScoped ? '"title"' : attachmentSearchName;
    const users = this.database.getCollection('users');
    const author = users
      ? `, (select coalesce(nickname, username) from ${catalogSearchTable(this.database, users)}
         where id = candidate."createdById") as author`
      : '';
    const systemFile =
      users && source === 'scoped'
        ? ', (candidate."createdById" is null and storage_key like :sharedPrefix) as system_file'
        : '';
    const scopeFields = isScoped
      ? ', ' +
        (isFolder ? 'id as folder_id' : 'folder_id') +
        ', company_id, company_area, transport_run_id, shipment_id'
      : '';
    const size = isFolder ? 'null' : isScoped ? 'file_size' : 'size';
    const words = this.request.includeFolders
      ? this.request.query
          .trim()
          .split(/[\s/]+/)
          .filter(Boolean)
      : [];
    const patterns = words.length > 1 ? words.map((term) => '%' + term.replace(/[!%_]/g, '!$&') + '%') : [pattern];
    const searchFilter = patterns.map((_, index) => name + ' ilike :term' + index + " escape '!'").join(' or ');
    const folderId = isScoped ? this.request.folderId : undefined;
    const folders = this.database.getCollection('process_document_folders');
    const folderTree =
      folderId && folders
        ? `with recursive folder_tree(id) as (
          select cast(:folderId as bigint)
          union
          select child.id from ${catalogSearchTable(this.database, folders)} as child
          join folder_tree parent on child.parent_folder_id = parent.id
        )`
        : '';
    const candidateFilter = isScoped
      ? 'and draft_token is null and (company_id is not null or transport_run_id is not null or shipment_id is not null)'
      : '';
    const scopes = this.request.path;
    const companyId =
      isScoped && this.pathRecordId(scopes, /^(company|corporate|customs|unassigned|permits|contracts):/);
    const shipmentId = isScoped && this.pathRecordId(scopes, /^shipment:/);
    const contractId = isScoped && this.pathRecordId(scopes, /^(contract|agreements):/);
    const runId = isScoped && this.pathRecordId(scopes, /^run:/);
    const shipments = companyId && this.database.getCollection('shipments');
    const runLinks = (runId || companyId) && this.database.getCollection('transport_run_shipments');
    const shipmentOwnerTable = shipments ? catalogSearchTable(this.database, shipments) : undefined;
    const runLinkTable = runLinks ? catalogSearchTable(this.database, runLinks) : undefined;
    const companyShipments = shipmentOwnerTable && `select id from ${shipmentOwnerTable} where company_id = :companyId`;
    const companyRuns =
      runLinkTable && companyShipments
        ? `transport_run_id in (select transport_run_id from ${runLinkTable} where shipment_id in (${companyShipments}))`
        : 'transport_run_id is not null';
    const ownerFilter = [
      isScoped && scopes[0] === 'ved' && 'and (transport_run_id is not null or shipment_id is not null)',
      shipmentId && 'and shipment_id = :shipmentId',
      contractId && 'and company_area = :contractArea',
      runId &&
        runLinkTable &&
        `and (transport_run_id = :runId or shipment_id in (
          select shipment_id from ${runLinkTable} where transport_run_id = :runId
        ))`,
      companyId &&
        companyShipments &&
        `and (company_id = :companyId or ${companyRuns} or shipment_id in (${companyShipments}))`,
    ]
      .filter(Boolean)
      .join(' ');
    const [results] = await this.database.sequelize.query(
      `${folderTree}
       select id::text as id, ${name} as name, "createdAt", ${size} as size${scopeFields}${author}${systemFile}
       from ${table} as candidate
       where (${searchFilter}) ${candidateFilter} ${ownerFilter} ${after ? 'and id < :after' : ''}
       ${folderTree ? 'and folder_id in (select id from folder_tree)' : ''}
       order by candidate.id desc limit :limit`,
      {
        replacements: {
          ...Object.fromEntries(patterns.map((term, index) => ['term' + index, term])),
          after,
          sharedPrefix: sharedDocumentKey('') + '%',
          folderId,
          limit,
          companyId,
          shipmentId,
          runId,
          contractArea: contractId && `contract:${contractId}`,
        },
      },
    );
    return (results as CandidateRow[]).map(
      (row): Candidate => ({
        id: row.id,
        title: row.name,
        source,
        author: row.system_file ? 'Система' : row.author,
        ...(row.createdAt && { createdAt: new Date(row.createdAt).toISOString() }),
        ...(row.size != null && { file_size: Number(row.size) }),
        folderId: documentRecordId(row.folder_id),
        companyId: documentRecordId(row.company_id),
        companyArea: row.company_area,
        runId: documentRecordId(row.transport_run_id),
        shipmentId: documentRecordId(row.shipment_id),
      }),
    );
  }

  private pathRecordId(path: string[], prefix: RegExp) {
    const key = path.find((key) => prefix.test(key));
    return key ? documentRecordId(key.split(':')[1]) : undefined;
  }

  async locations(candidate: Candidate): Promise<CatalogFileLocation[]> {
    try {
      return candidate.source !== 'attachment'
        ? await this.scopedLocations(candidate)
        : await this.attachmentLocations(candidate.id);
    } catch (error) {
      if (error instanceof ProcessDocumentsError && unavailableCodes.has(error.code)) return [];
      throw error;
    }
  }

  private async scopedLocations(file: Candidate): Promise<CatalogFileLocation[]> {
    const { companyId, companyArea, runId, shipmentId, folderId } = file;
    const sections = await this.memo(['scoped', companyId, companyArea, runId, shipmentId], () =>
      this.scopedPaths(file),
    );
    if (!sections.length) return [];

    const { scope, trail: folders } = await this.memo(
      ['folders', companyId, companyArea, runId, shipmentId, folderId],
      async () => {
        const firstRun = sections[0].find((node): node is Extract<CatalogNode, { type: 'run' }> => node.type === 'run');
        const scope = await this.scopes.resolve({
          companyId: runId ? firstRun?.company?.id.toString() : companyId,
          companyArea,
          runId,
          shipmentId: shipmentId ?? null,
          draftToken: null,
          operation: 'read',
          actor: this.actor,
        });
        await this.scopes.assertFolderAccess(folderId ?? null, scope, 'read', this.actor);
        return { scope, trail: await this.scopes.getBreadcrumbs(folderId ?? null, scope) };
      },
    );

    if (file.source === 'folder') {
      const parent = folders.at(-2);
      if (
        isManagedCompanyFolder(
          scope,
          folders.map(({ title }) => title),
        ) ||
        isShipmentDepartmentFolder({
          shipmentId: shipmentId ?? null,
          parentFolderId: parent?.id ?? null,
          title: file.title,
        })
      ) {
        file.author = 'Система';
      }
      const sizes = this.sizes;
      if (sizes) {
        const totals = await this.memo(['sizes', scope], () => sizes.listing(scope, this.actor));
        file.file_size = totals.folders.get(file.id) ?? 0;
      }
    }
    const canDownload =
      file.source !== 'folder' &&
      (await this.memo(['download', companyId, companyArea, runId, shipmentId, folderId], async () => {
        try {
          const scope = await this.scopes.resolve({
            companyId,
            companyArea,
            runId,
            shipmentId: shipmentId ?? null,
            draftToken: null,
            operation: 'download',
            actor: this.actor,
          });
          await this.scopes.assertFolderAccess(folderId ?? null, scope, 'download', this.actor);
          return true;
        } catch (error) {
          if (error instanceof ProcessDocumentsError && unavailableCodes.has(error.code)) return false;
          throw error;
        }
      }));
    const standalone = this.request.path[0];
    const company = sections[0][0];
    if (standalone?.startsWith('corporate:') && company?.type === 'company') {
      const requestFolder = folders[0] && isCompanyRequestFolder(folders[0].title);
      if (this.request.folderId || (requestFolder && folders[1]?.title === companyRequestFolderTypes.our_companies)) {
        return [
          {
            nodes: [
              {
                type: 'corporate',
                company: company.company,
                ...(companyArea === 'company' && { companyArea: 'company' as const }),
              },
            ],
            folders,
            canDownload,
            target: { kind: file.source === 'folder' ? 'folder' : 'scoped' },
          },
        ];
      }
      return [];
    }
    return sections.map((nodes) => ({
      nodes,
      folders,
      canDownload,
      target: { kind: file.source === 'folder' ? 'folder' : 'scoped' },
    }));
  }

  private async scopedPaths({ companyId, companyArea, runId, shipmentId }: Candidate): Promise<CatalogNode[][]> {
    if ((runId || shipmentId) && !this.request.path[0]?.match(/^(run|shipment):/)) {
      if (this.request.path.length && this.request.path[0] !== 'ved') return [];
      const rows = await readProcessRows(this.database, { runId, shipmentId });
      if (runId) return rows.length ? [processPath(rows[0], 'run')] : [];
      const paths: CatalogNode[][] = [];
      for (const row of rows) {
        if (row.runId && !row.companyId) {
          try {
            await this.memo(['readRun', row.runId], () =>
              this.access.assertRunAccess(String(row.runId), 'read', this.actor, null),
            );
          } catch (error) {
            if (error instanceof ProcessDocumentsError && unavailableCodes.has(error.code)) continue;
            throw error;
          }
        }
        paths.push(processPath(row, 'shipment'));
      }
      return paths;
    }
    if (runId) return this.runPaths(runId);
    if (shipmentId) {
      const standaloneRun = this.pathRecordId(this.request.path.slice(0, 1), /^run:/);
      const shipment = await this.readOne('shipments', shipmentId, {
        fields: ['id', 'shipment_number', 'company_id'],
        filter: standaloneRun ? { 'runs.id': standaloneRun } : undefined,
      });
      if (!shipment) return [];
      const node: CatalogNode = {
        type: 'shipment',
        shipment: { id: shipmentId, title: `Поставка №${shipment.shipment_number ?? shipmentId}` },
      };
      if (this.request.path[0] === `shipment:${shipmentId}`) return [[node]];
      if (standaloneRun) {
        const paths = await this.runPaths(standaloneRun);
        return paths.map((path) => [...path, node]);
      }
      return [];
    }
    const company = await this.company(companyId);
    if (!company) return [];
    const home: CatalogNode = { type: 'company', company };
    if (companyArea === 'permits') return [[home, { type: 'permits', company }]];
    const contractId = contractAreaId(companyArea);
    if (contractId) {
      const contracts = await this.contractPaths(contractId, company);
      return contracts.map((path) => [...path, { ...path[3], type: 'agreements' }]);
    }
    if (
      companyArea === 'company' ||
      (companyArea === undefined && this.request.folderId && this.request.path[0]?.startsWith('corporate:'))
    ) {
      return [[home]];
    }
    return [];
  }

  private async runPaths(runId: string): Promise<CatalogNode[][]> {
    if (this.request.path[0] !== 'run:' + runId) return [];
    const run = await this.readOne('transport_runs', runId, {
      fields: ['id', 'run_number'],
      appends: ['vehicle.registration_number'],
    });
    return run ? [[{ type: 'run', run: { id: runId, title: runCatalogTitle(run) } }]] : [];
  }

  private contractPaths(id: string, company: CatalogItem): Promise<ContractPath[]> {
    return this.memo(['contract', id, company.id], async () => {
      const contract = await this.readOne('contracts', id, {
        fields: ['id', 'name', 'is_active'],
        filter: { 'importers.id': company.id },
      });
      if (!contract) return [];
      const active = contract.is_active === true;
      const { sections } = await this.companySections(String(company.id));
      if (!sections.contracts || sections[contractStatusSection(active)] === false) return [];
      return [
        [
          { type: 'company', company },
          { type: 'contracts', company },
          { type: 'contractStatus', company, active },
          { type: 'contract', company, contract: { id, title: String(contract.name ?? id) } },
        ],
      ];
    });
  }

  private permitOwnerFilter(): Promise<Filter | null> | Filter | null {
    if (!this.database.getCollection('permit_documents')?.getField('documents')) return null;
    if (this.request.path[0]?.startsWith('permit:')) return this.permission('permit_documents', 'get', 'documents');
    if (this.request.path.some((key) => /^(contracts|contract|contractStatus):/.test(key))) return null;
    return {};
  }

  private searchesContractAttachments() {
    return (
      !this.request.path.some((key) => /^(permits|permit|permitGroup):/.test(key)) &&
      !!this.database.getCollection('contracts')?.getField('documents')
    );
  }

  private async attachmentLocations(id: string): Promise<CatalogFileLocation[]> {
    const locations: CatalogFileLocation[] = [];
    for (const collection of ['contracts', 'permit_documents'] as const) {
      const standalonePermit = this.request.path[0]?.startsWith('permit:');
      if (collection === 'contracts' && !this.searchesContractAttachments()) continue;
      const permissions = collection === 'permit_documents' ? await this.permitOwnerFilter() : {};
      if (!permissions) continue;
      let fields = ['id'];
      if (collection === 'permit_documents') {
        fields = fields.concat(
          standalonePermit ? await this.readableFields(collection, ['title'], ['get']) : ['company_id'],
        );
      }
      const owners = await this.database.getRepository(collection).find({
        fields,
        ...(collection === 'contracts' && { appends: ['importers.id'] }),
        filter: { $and: [permissions, { 'documents.id': id }] },
        sort: ['id'],
      });
      for (const owner of owners) {
        const row = record(owner.toJSON());
        const ownerId = documentRecordId(row.id);
        if (!ownerId) continue;
        const target = { kind: 'attachment' as const, collection, ownerId };
        if (collection === 'contracts') {
          for (const companyRef of rows(row.importers)) {
            const company = await this.company(documentRecordId(companyRef.id));
            if (!company) continue;
            const paths = await this.contractPaths(ownerId, company);
            for (const nodes of paths) {
              const section = contractStatusSection(nodes[2].active);
              const canDownload = await this.memo(['contract-download', company.id, section], () =>
                this.access.catalogDownload(section, String(company.id), this.actor),
              );
              locations.push({ nodes, folders: [], target, canDownload });
            }
          }
        } else if (standalonePermit) {
          if (this.request.path[0] !== `permit:${ownerId}` || !(await this.permitCardReadable(ownerId))) continue;
          const permit = { id: ownerId, title: String(row.title ?? 'Разрешительный документ') };
          locations.push({
            nodes: [{ type: 'permit', permit }],
            folders: [],
            target,
            canDownload: await this.permitCardReadable(ownerId, 'download'),
          });
        } else {
          const companyId = documentRecordId(row.company_id);
          if (!companyId) continue;
          const path = await this.permitPath(ownerId, companyId);
          if (!path) continue;
          const { nodes, section } = path;
          const canDownload = await this.memo(['permit-download', companyId, section], () =>
            this.access.catalogDownload(section, companyId, this.actor),
          );
          locations.push({ nodes, folders: [], target, canDownload });
        }
      }
    }
    return locations;
  }

  private permitCardReadable(id: string, operation: 'read' | 'download' = 'read') {
    return this.memo(['permit-card', id, operation], async () => {
      try {
        await this.access.assertAttachmentSection('permits', id, operation, this.actor);
        return true;
      } catch (error) {
        if (error instanceof ProcessDocumentsError && unavailableCodes.has(error.code)) return false;
        throw error;
      }
    });
  }

  private async permitPath(id: string, companyId: string) {
    const company = await this.company(companyId);
    if (!company) return;
    const { sections } = await this.companySections(companyId);
    if (!sections.permits) return;
    const folders = await this.memo(['permit-folders', companyId], () =>
      readPermitCatalogFolders(this.database, companyId),
    );
    const path = locateFolder(folders, (folder) => !!folder.attachments?.some((owner) => String(owner) === id));
    if (!path?.length) return;
    const section = permitGroupSection(path[0].id);
    if (sections[section] === false) return;
    const nodes: CatalogNode[] = [
      { type: 'company', company },
      { type: 'permits', company },
      ...path.map(({ id, title }): CatalogNode => ({ type: 'permitGroup', company, folder: { id, title } })),
    ];
    return { nodes, section };
  }

  private async company(id: string | undefined): Promise<CatalogItem | undefined> {
    if (!id) return;
    const row = await this.readOne('our_companies', id, { fields: ['id', 'name'] });
    if (row && isCatalogCompanyVisible((await this.companySections(id)).sections)) {
      return { id, title: String(row.name ?? id) };
    }
  }

  private companySections(id: string) {
    return this.memo(['sections', id], () => this.access.sectionPermissions(id, this.actor));
  }

  private permission(collection: string, action: 'list' | 'get', field?: string) {
    return this.memo(['permission', collection, action, field], () =>
      this.access.permissionFilter(collection, action, this.actor, field),
    );
  }

  private async readableFields(collection: string, fields: string[], actions: Array<'list' | 'get'>) {
    const allowed = await Promise.all(
      fields.map(
        async (field) =>
          field === 'id' ||
          (await Promise.all(actions.map((action) => this.permission(collection, action, field)))).every(Boolean),
      ),
    );
    return fields.filter((_, index) => allowed[index]);
  }

  private readOne(collection: string, id: string, options: { fields: string[]; appends?: string[]; filter?: Filter }) {
    return this.memo(['owner', collection, id, options], async () => {
      if (!this.database.hasCollection(collection)) return;
      const conditions: Filter[] = [{ id }, options.filter ?? {}];
      let { fields, appends } = options;
      if (this.request.path[0]?.match(/^(run|shipment|permit|corporate):/)) {
        const get = await this.permission(collection, 'get');
        if (!get) return;
        const list = await this.permission(collection, 'list');
        conditions.unshift(get, list ?? {});
        const actions: Array<'list' | 'get'> = list ? ['get', 'list'] : ['get'];
        [fields, appends] = await Promise.all([
          this.readableFields(collection, fields, actions),
          this.readableFields(collection, appends ?? [], actions),
        ]);
      }
      const row = await this.database.getRepository(collection).findOne({
        fields,
        appends,
        filter: { $and: conditions },
      });
      return row && record(row.toJSON());
    });
  }

  private memo<T>(key: unknown[], load: () => Promise<T>): Promise<T> {
    const identifier = JSON.stringify(key);
    const existing = this.cache.get(identifier);
    if (existing) return existing as Promise<T>;
    const value = load();
    this.cache.set(identifier, value);
    return value;
  }
}
