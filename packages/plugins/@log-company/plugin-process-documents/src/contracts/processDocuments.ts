/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

export const PROCESS_DOCUMENTS_DRAFT_FIELD = '_shipmentDocumentsDraftToken';
export const MAX_DOCUMENT_UPLOAD_ENTRIES = 1000;
export const MAX_DOCUMENT_UPLOAD_PATH_SEGMENTS = 200;
export const FORM_DOCUMENT_DRAFT_HEADER = 'X-Log-Company-Form-Documents';
export const FORM_DOCUMENT_REMOVALS_HEADER = 'X-Log-Company-Form-Removals';
export const FORM_DOCUMENT_DRAFT_PENDING = 'pending';
export const PERMIT_DOCUMENT_FOLDERS_META = 'logCompanyDocumentFolders';

export const companyRequestFolderTitle = 'По запросу';
export const companyRequestFolderTypes = {
  our_companies: 'Учредительные документы',
  contracts: 'Контракт',
} as const;
export type CompanyRequestFolderName =
  | typeof companyRequestFolderTitle
  | (typeof companyRequestFolderTypes)[keyof typeof companyRequestFolderTypes];

export function isCompanyRequestFolder(title: string): boolean {
  const normalized = title.trim().replace(/\s+/g, ' ').toLowerCase();
  return normalized === 'по запросу' || normalized === 'по запросам';
}

export const documentFormResources = [
  'shipments',
  'transport_runs',
  'permit_documents',
  'our_companies',
  'contracts',
] as const;
export type DocumentFormResource = (typeof documentFormResources)[number];
export function isDocumentFormResource(resource: unknown): resource is DocumentFormResource {
  return documentFormResources.some((name) => name === resource);
}

export function documentRecordId(value: unknown): string | undefined {
  if (typeof value !== 'string' && typeof value !== 'number') return;
  if (typeof value === 'number' && !Number.isSafeInteger(value)) return;
  const id = String(value);
  if (/^[1-9][0-9]{0,18}$/.test(id) && (id.length < 19 || id <= '9223372036854775807')) return id;
}

export interface FormDocumentSaveTarget {
  resource: DocumentFormResource;
  recordId: string | null;
}

export interface FormDocumentBatch {
  token: string;
  files: { id: string; name: string; size: number }[];
  emptyFolders?: string[];
}

export function supportsFormFolderUploads(resource: DocumentFormResource): boolean {
  return resource === 'shipments' || resource === 'transport_runs';
}

export function supportsFormFolderTarget(resource: DocumentFormResource): boolean {
  return resource === 'our_companies' || supportsFormFolderUploads(resource);
}

export type DocumentIdentifier = string | number;
export type CompanyDocumentArea = 'company' | 'permits' | `contract:${string}`;
export function contractAreaId(area: unknown): string | undefined {
  return typeof area === 'string' && area.startsWith('contract:') ? documentRecordId(area.slice(9)) : undefined;
}
export function isCompanyDocumentArea(value: unknown): value is CompanyDocumentArea {
  return value === 'company' || value === 'permits' || contractAreaId(value) !== undefined;
}

export type DocumentRequestScope =
  | { cargoOrderId: DocumentIdentifier; shipmentId?: undefined; draftToken?: undefined }
  | { shipmentId: DocumentIdentifier; draftToken?: undefined }
  | { draftToken: string; shipmentId?: undefined }
  | {
      companyId: DocumentIdentifier;
      companyArea?: CompanyDocumentArea;
      runId?: undefined;
      shipmentId?: undefined;
      draftToken?: undefined;
    }
  | { runId: DocumentIdentifier; companyId?: DocumentIdentifier; shipmentId?: undefined; draftToken?: undefined };

export type FolderGrant = { kind: 'role' | 'user'; subject: string; level: 'read' | 'write' | 'delete' };

// The existing company key applies only to documents stored directly in the company.
export const documentFileSections = ['company', 'corporate', 'ved', 'permits', 'contracts', 'requests'] as const;
export const contractStatusSections = ['contractsActive', 'contractsInactive'] as const;
export function contractStatusSection(active: boolean): (typeof contractStatusSections)[number] {
  return active ? 'contractsActive' : 'contractsInactive';
}
export const documentSubsections = [
  ...contractStatusSections,
  'permitsWorking',
  'permitsArchive',
  'permitsRenewed',
] as const;
export const documentSections = [...documentFileSections, ...documentSubsections, 'allFiles'] as const;
export const subsectionTitles = {
  permitsWorking: 'В работе',
  permitsArchive: 'Архив',
  permitsRenewed: 'Возобновлённые',
  contractsActive: 'Действующий',
  contractsInactive: 'Недействующий',
} as const;
export function isDocumentSubsection(section: DocumentSection): section is (typeof documentSubsections)[number] {
  return documentSubsections.some((value) => value === section);
}
export const documentRights = ['read', 'write', 'download', 'rename', 'delete'] as const;
export type DocumentSection = (typeof documentSections)[number];
export type DocumentRight = (typeof documentRights)[number];
export type DocumentRights = Partial<Record<DocumentRight, boolean>>;

export function defaultDocumentSectionRights(section: DocumentSection): DocumentRights {
  if (isDocumentSubsection(section)) return {};
  if (section === 'allFiles') return { read: false, write: false, download: false, rename: false, delete: false };
  return { read: false, rename: false, delete: false };
}

export function documentSectionPath(section: DocumentSection): DocumentSection[] {
  if (isDocumentSubsection(section)) return [section.startsWith('contracts') ? 'contracts' : 'permits', section];
  if (section === 'corporate') return ['company', 'requests', 'corporate'];
  if (section === 'requests') return ['company', 'requests'];
  return [section];
}

export interface DocumentAccessRule {
  kind: FolderGrant['kind'];
  subject: string;
  rights: DocumentRights;
}
export type FolderAccess = FolderGrant[] | { rules: DocumentAccessRule[]; defaultAllow?: false };

export type DocumentPatternOwner = 'company' | 'corporate' | 'permits' | 'contract' | 'run' | 'shipment' | 'cargo';

export function normalizeFolderPatternTitle(title: string): string {
  return title.trim().normalize('NFC').toLowerCase();
}

export function documentPatternKey(owner: DocumentPatternOwner, path: readonly string[]): string {
  return JSON.stringify([owner, ...path.map(normalizeFolderPatternTitle)]);
}

export function documentPatternSections(owner: DocumentPatternOwner, path: readonly string[]): DocumentSection[] {
  if (owner === 'cargo') return [];
  if (owner === 'run' || owner === 'shipment') return ['ved'];
  if (owner === 'contract') return ['contracts'];
  if (owner === 'company' && isCompanyRequestFolder(path[0] ?? '')) {
    return documentSectionPath(path[1] === companyRequestFolderTypes.our_companies ? 'corporate' : 'requests');
  }
  return documentSectionPath(owner);
}

export type VedRuleTarget =
  | 'runs'
  | 'shipments'
  | `process:${string}`
  | `run:${string}`
  | `shipment:${string}`
  | `legacy:${string}`;

export function isVedRuleTarget(value: unknown): value is VedRuleTarget {
  if (value === 'runs' || value === 'shipments' || value === 'legacy:all') return true;
  if (typeof value !== 'string') return false;
  const [kind, id, extra] = value.split(':');
  if (extra !== undefined || !documentRecordId(id)) return false;
  return kind === 'run' || kind === 'shipment' || kind === 'legacy' || (kind === 'process' && Number(id) <= 2147483647);
}

export interface VedAccessRow {
  processNumber: number | null;
  runId: string | null;
  runTitle: string | null;
  shipmentId: string | null;
  shipmentTitle: string | null;
  companyId: string | null;
}

export interface VedAccessJournal {
  rows: VedAccessRow[];
  rules: { target: VedRuleTarget; rules: DocumentAccessRule[] }[];
  legacyAllFiles: { companyId: string | null; rules: DocumentAccessRule[] }[];
}

export interface DocumentAccessJournal {
  ved?: VedAccessJournal;
  companies: { id: string; title: string }[];
  sections: { section: DocumentSection; companyId: string | null; rules: DocumentAccessRule[] }[];
  patterns: {
    key: string;
    owner: DocumentPatternOwner;
    path: string[];
    folderId?: string;
    matchCount: number;
    rules: DocumentAccessRule[];
  }[];
  folders: {
    id: string;
    parentId: string | null;
    title: string;
    key: string;
    companyIds: string[];
    ownerId: string;
    ownerTitle: string;
    contractActive?: boolean;
    grants: FolderAccess | null;
  }[];
}

export interface FolderPatternAccessResponse {
  key: string;
  ownerLabel: string;
  path: string[];
  matches: string[];
  matchCount: number;
  rules: DocumentAccessRule[];
  constraints: FolderAccessConstraint[];
}

export interface LocalFolderAccessChange {
  grants: FolderAccess | null;
  expectedGrants: FolderAccess | null;
}

export const maxDocumentAccessChanges = 2000;

export type DocumentAccessChange =
  | {
      kind: 'ved';
      target: VedRuleTarget;
      rules: DocumentAccessRule[];
      expectedRules: DocumentAccessRule[];
    }
  | {
      kind: 'section';
      section: DocumentSection;
      companyId?: DocumentIdentifier;
      rules: DocumentAccessRule[];
      expectedRules: DocumentAccessRule[];
    }
  | ({ kind: 'folder'; folderId: DocumentIdentifier } & LocalFolderAccessChange)
  | {
      kind: 'pattern';
      folderId?: DocumentIdentifier;
      key: string;
      rules: DocumentAccessRule[];
      expectedRules: DocumentAccessRule[];
    };

export interface AllFilesPolicy {
  common: DocumentAccessRule[];
  local: DocumentAccessRule[];
}

export interface SectionAccessResponse {
  rules: DocumentAccessRule[];
  inherited: DocumentAccessRule[];
  allFiles?: AllFilesPolicy;
  ved?: {
    links: Pick<VedAccessRow, 'processNumber' | 'runId' | 'shipmentId'>[];
    rules: VedAccessJournal['rules'];
  };
}

export type FolderAccessConstraint =
  | { type: 'folder'; title: string; grants: FolderAccess; folderId?: DocumentIdentifier; patternKey?: string }
  | {
      type: 'section';
      title: string;
      section: DocumentSection;
      policies: SectionAccessResponse[];
      readPolicies?: SectionAccessResponse[];
    };

export interface SectionPermissions {
  accessRevision?: string;
  sections: Record<(typeof documentFileSections)[number], boolean> &
    Partial<Record<(typeof documentSubsections)[number], boolean>>;
  canManageAccess: boolean;
}

export interface DocumentFolderDto {
  file_size?: number;
  id: DocumentIdentifier;
  title: string;
  createdAt?: string | null;
  updatedAt?: string | null;
  author?: string;
  updatedByName?: string;
  grants?: FolderAccess | null;
  canRename?: boolean;
  canDelete?: boolean;
  canWrite?: boolean;
  canDownload?: boolean;
}

export interface ProcessDocumentDto extends DocumentFolderDto {
  original_filename?: string;
  mime_type?: string;
  deletionVersion?: string;
}

export function isDocumentDeletionVersion(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
}

export interface DocumentsListResponse {
  orderSizes?: Record<string, number>;
  storageIssue?: import('./documentIntegrity').FolderIssue;
  unavailableFiles?: import('./documentIntegrity').UnavailableFile[];
  currentFolder?: DocumentFolderDto | null;
  breadcrumbs: Array<{ id: DocumentIdentifier; title: string }>;
  folders: DocumentFolderDto[];
  files: ProcessDocumentDto[];
  emptyRequestFolders?: CompanyRequestFolderName[];
  virtualFolderWrite?: Partial<Record<CompanyRequestFolderName, boolean>>;
  permissions: {
    canDownload?: boolean;
    canWrite: boolean;
    canDelete: boolean;
    canRename?: boolean;
    canManageAccess?: boolean;
  };
}

export interface FolderDeleteSummary {
  title?: string;
  deletionVersion?: string;
  folders: number;
  files: number;
}

export const shipmentDepartmentFolders = ['Менеджеры', 'Декларанты', 'Бухгалтерия', 'Юристы', 'Карго'] as const;
