/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React, { useEffect, useMemo, useState } from 'react';
import { useAPIClient } from '@nocobase/client';
import { Alert, Button, Input, Modal, Space, Spin, Typography, message } from 'antd';
import { ArrowLeftOutlined, FolderOutlined, LockOutlined, SearchOutlined } from '@ant-design/icons';
import {
  DocumentsCatalogApi,
  ProcessDocumentsApi,
  RecordAttachmentsApi,
  getDocumentErrorText,
} from '../../../entities/process-document';
import type { CatalogFolder, CatalogItem, CatalogQuery } from '../../../entities/process-document';
import type { DocumentRequestScope, DocumentSection, SectionPermissions } from '../../../../contracts/processDocuments';
import { DocumentOwnerFoldersAccessDialog } from './DocumentFolderAccessDialog';
import { DocumentSectionAccessDialog } from './DocumentSectionAccessDialog';
import { CatalogRows, DocumentsCatalogList } from './DocumentsCatalogList';
import { RunDocuments } from './RunDocuments';
import { ScopedDocuments } from './ScopedDocuments';
import { CompanyRequestDocuments } from './CompanyRequestDocuments';
import { documentActions, openDocumentTab, DocumentPreviewDialog, downloadDocument } from './DocumentPreviewDialog';
import { useDocumentArchive } from './DocumentArchiveDialog';
import type { DocumentPreviewTarget } from './DocumentPreviewDialog';
import { CompanyFileWindows, CompanyWindowContext } from './CompanyFileWindows';
import type { ExtraDocumentFolder } from './DocumentsList';
import { CatalogFileSearchResults, searchLocation } from './CatalogFileSearchResults';
import {
  catalogNodeKey,
  catalogNodeTitle as title,
  catalogSearchMaxLength,
  catalogSearchMinLength,
  type CatalogNode,
  type CatalogSearchHit,
} from '../../../../contracts/documentCatalog';
import { useFolderBack } from '../model/useFolderBack';
import { DocumentCatalogContext } from './DocumentCatalogContext';
import type { CatalogFolderLocation } from './DocumentCatalogContext';

export type { CatalogNode } from '../../../../contracts/documentCatalog';

function useCatalogFolderActions(open: (node: CatalogNode) => void) {
  const downloadFolder = React.useContext(DocumentCatalogContext)?.downloadFolder;
  function folder(node: CatalogNode) {
    return {
      open: () => open(node),
      download: downloadFolder && (() => downloadFolder(catalogNodeKey(node))),
    };
  }
  function rows(getNode: (item: CatalogItem) => CatalogNode | undefined) {
    return {
      open: (item: CatalogItem) => {
        const node = getNode(item);
        if (node) open(node);
      },
      download:
        downloadFolder &&
        ((item: CatalogItem) => {
          const node = getNode(item);
          if (node) downloadFolder(catalogNodeKey(node));
        }),
    };
  }
  return { folder, rows };
}

function Contents({
  node,
  api,
  open,
  readOnly,
  permissions,
  editSections,
  editOwner,
}: {
  node: CatalogNode;
  api: DocumentsCatalogApi;
  open: (node: CatalogNode) => void;
  readOnly: boolean;
  permissions?: SectionPermissions;
  editOwner?: (scope: DocumentRequestScope, title: string) => void;
  editSections?: (company: CatalogItem, section?: DocumentSection) => void;
}) {
  const actions = useCatalogFolderActions(open);
  switch (node.type) {
    case 'catalog':
      return null;
    case 'company':
      return permissions ? (
        <CompanyHome
          company={node.company}
          permissions={permissions}
          readOnly={readOnly}
          open={open}
          editSections={editSections}
        />
      ) : (
        <Spin size="small" />
      );
    case 'contracts':
      return (
        <CatalogRows
          rows={[
            { id: 'active', title: 'Действующий', author: 'Система' },
            { id: 'inactive', title: 'Недействующий', author: 'Система' },
          ]}
          {...actions.rows(({ id }) => ({ type: 'contractStatus', company: node.company, active: id === 'active' }))}
        />
      );
    case 'contractStatus':
      return (
        <DocumentsCatalogList
          api={api}
          query={{ kind: 'contracts', companyId: node.company.id, active: node.active }}
          {...actions.rows((contract) => ({ type: 'contract', company: node.company, contract }))}
        />
      );
    case 'contract':
      return (
        <CatalogAttachments
          api={api}
          query={{ kind: 'contractAttachments', companyId: node.company.id, contractId: node.contract.id }}
          extraFolders={[
            {
              id: 'agreements',
              title: 'Доп. соглашение',
              uploadScope: !readOnly
                ? { companyId: node.company.id, companyArea: ('contract:' + node.contract.id) as `contract:${string}` }
                : undefined,
              ...actions.folder({ ...node, type: 'agreements' }),
            },
          ]}
        />
      );
    case 'agreements':
      return <ContractAgreements company={node.company} contract={node.contract} readOnly={readOnly} />;
    case 'customs':
      return <StandardFolders api={api} company={node.company} kind="runs" open={open} />;
    case 'unassigned':
      return (
        <DocumentsCatalogList
          api={api}
          query={{ kind: 'shipments', companyId: node.company.id }}
          editAccess={editOwner && ((shipment) => editOwner({ shipmentId: shipment.id }, shipment.title))}
          {...actions.rows((shipment) => ({ type: 'shipment', shipment }))}
        />
      );
    case 'run':
      return (
        <RunDocuments runId={node.run.id} companyId={node.company?.id} readOnly>
          <Typography.Text strong>Карточки ДТ ТС</Typography.Text>
          <DocumentsCatalogList
            api={api}
            query={{ kind: 'shipments', companyId: node.company?.id, runId: node.run.id }}
            editAccess={editOwner && ((shipment) => editOwner({ shipmentId: shipment.id }, shipment.title))}
            {...actions.rows((shipment) => ({ type: 'shipment', shipment }))}
          />
        </RunDocuments>
      );
    case 'shipment':
      return <ShipmentFiles shipment={node.shipment} />;
    case 'corporate':
      return (
        <CorporateFiles
          company={node.company}
          folderId={node.folderId}
          companyArea={node.companyArea}
          readOnly={readOnly}
        />
      );
    case 'permits':
      return <StandardFolders api={api} company={node.company} kind="permits" open={open} />;
    case 'runGroup':
    case 'permitGroup':
      if (node.folder.attachments) {
        return (
          <CatalogAttachments
            api={api}
            query={{ kind: 'permitAttachments', companyId: node.company.id, permitIds: node.folder.attachments }}
          />
        );
      }
      if (node.folder.items) {
        return (
          <CatalogRows
            rows={node.folder.items}
            editAccess={editOwner && ((run) => editOwner({ runId: run.id, companyId: node.company.id }, run.title))}
            {...actions.rows((run) => ({ type: 'run', company: node.company, run }))}
          />
        );
      }
      return (
        <CatalogRows
          rows={(node.folder.children ?? []).map(({ id, title }) => ({ id, title, author: 'Система' }))}
          {...actions.rows(({ id }) => {
            const folder = node.folder.children?.find((item) => item.id === id);
            return folder && { ...node, folder };
          })}
        />
      );
    case 'permit':
      return <CatalogAttachments api={api} query={{ kind: 'attachments', permitId: node.permit.id }} />;
  }
}

function CompanyHome({
  company,
  permissions,
  readOnly,
  open,
  editSections,
}: {
  company: CatalogItem;
  permissions: SectionPermissions;
  editSections?: (company: CatalogItem, section?: DocumentSection) => void;
  readOnly: boolean;
  open: (node: CatalogNode) => void;
}) {
  const scope = useMemo(() => ({ companyId: company.id, companyArea: 'company' as const }), [company.id]);
  const actions = useCatalogFolderActions(open);
  const links = (['customs', 'permits', 'contracts'] as const).filter(
    (type) => permissions.sections[type === 'customs' ? 'ved' : type],
  );
  const extraFolders = links.map((type) => {
    const node: CatalogNode = { type, company };
    return {
      id: `section:${type}`,
      node,
      title: title(node),
      ...actions.folder(node),
      editAccess: editSections && (() => editSections(company, type === 'customs' ? 'ved' : type)),
    };
  });
  return permissions.sections.company ? (
    <ScopedDocuments
      title={company.title}
      requestScope={scope}
      readOnly={readOnly}
      editRequestAccess={editSections && (() => editSections(company, 'requests'))}
      showRequestFolders
      extraFolders={extraFolders}
    />
  ) : (
    <CatalogRows
      rows={extraFolders.map((folder) => ({ ...folder, author: 'Система' }))}
      editAccess={editSections && ((row) => extraFolders.find(({ id }) => id === row.id)?.editAccess?.())}
      {...actions.rows((row) => extraFolders.find(({ id }) => id === row.id)?.node)}
    />
  );
}

function StandardFolders({
  api,
  company,
  kind,
  open,
}: {
  api: DocumentsCatalogApi;
  company: CatalogItem;
  kind: 'runs' | 'permits';
  open: (node: CatalogNode) => void;
}) {
  const [folders, setFolders] = useState<CatalogFolder[]>();
  const actions = useCatalogFolderActions(open);
  const [error, setError] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const permitsScope = useMemo(() => ({ companyId: company.id, companyArea: 'permits' as const }), [company.id]);
  useEffect(() => {
    let active = true;
    setError(undefined);
    api
      .folders(kind, company.id)
      .then((result) => {
        if (active) setFolders(result);
      })
      .catch((reason) => {
        if (active) setError(getDocumentErrorText(reason, 'Не удалось открыть папку.'));
      });
    return () => {
      active = false;
    };
  }, [api, kind, company.id, attempt]);
  const status = error ? (
    <Alert type="error" message={error} action={<Button onClick={() => setAttempt(attempt + 1)}>Повторить</Button>} />
  ) : !folders ? (
    <Spin size="small" />
  ) : null;
  if (kind === 'permits') {
    const extraFolders = (folders ?? []).map((folder) => ({
      id: folder.id,
      title: folder.title,
      author: 'Система',
      ...actions.folder({ type: 'permitGroup', company, folder }),
    }));
    return (
      <ScopedDocuments
        title="Разрешительные документы"
        requestScope={permitsScope}
        extraFolders={extraFolders}
        readOnly
      >
        {status}
      </ScopedDocuments>
    );
  }
  if (status) return status;
  const rows = (folders ?? []).map((folder) => ({ id: folder.id, title: folder.title, author: 'Система' }));
  rows.push({ id: 'unassigned', title: 'Карточки ДТ без ТС', author: 'Система' });
  return (
    <CatalogRows
      rows={rows}
      {...actions.rows(({ id }) => {
        if (id === 'unassigned') return { type: 'unassigned', company };
        const folder = folders?.find((item) => item.id === id);
        return folder && { type: 'runGroup', company, folder };
      })}
    />
  );
}

function ShipmentFiles({ shipment }: { shipment: CatalogItem }) {
  const scope = useMemo(() => ({ shipmentId: shipment.id }), [shipment.id]);
  return <ScopedDocuments title="Документы ДТ" requestScope={scope} readOnly />;
}

function ContractAgreements({
  company,
  contract,
  readOnly,
}: {
  company: CatalogItem;
  contract: CatalogItem;
  readOnly: boolean;
}) {
  const scope = useMemo(
    () => ({ companyId: company.id, companyArea: `contract:${contract.id}` as const }),
    [company.id, contract.id],
  );
  return <ScopedDocuments title="Доп. соглашение" requestScope={scope} readOnly={readOnly} />;
}

function CorporateFiles({
  company,
  folderId,
  readOnly,
  companyArea,
}: {
  company: CatalogItem;
  folderId?: CatalogItem['id'];
  readOnly: boolean;
  companyArea?: 'company';
}) {
  const scope = useMemo(
    () => ({ companyId: company.id, ...(companyArea && { companyArea }) }),
    [company.id, companyArea],
  );
  if (!folderId) return <CompanyRequestDocuments recordId={company.id} readOnly={readOnly} />;
  return (
    <ScopedDocuments
      title={companyArea ? company.title : 'Учредительные документы'}
      rootFolderId={folderId}
      requestScope={scope}
      readOnly={readOnly}
    />
  );
}

function CatalogAttachments({
  api,
  query,
  extraFolders,
}: {
  api: DocumentsCatalogApi;
  query: Extract<CatalogQuery, { kind: 'attachments' | 'permitAttachments' | 'contractAttachments' }>;
  extraFolders?: ExtraDocumentFolder[];
}) {
  const client = useAPIClient();
  const [preview, setPreview] = useState<DocumentPreviewTarget>();
  function target(file: CatalogItem): DocumentPreviewTarget | undefined {
    if (query.kind === 'contractAttachments') {
      const owner = { companyId: query.companyId, contractId: query.contractId };
      return {
        name: file.title,
        size: file.file_size,
        ...documentActions(client, file, {
          collection: 'contracts',
          companyId: owner.companyId,
          recordId: owner.contractId,
          attachmentId: file.id,
        }),
        load: (signal) => api.openCatalogAttachment(owner, file.id, signal),
      };
    }
    if (query.kind === 'permitAttachments') {
      const owner = file.attachmentOwnerId;
      if (owner === undefined) return;
      return {
        name: file.title,
        size: file.file_size,
        ...documentActions(client, file, {
          collection: 'permit_documents',
          companyId: query.companyId,
          recordId: owner,
          attachmentId: file.id,
        }),
        load: (signal) => api.openPermitCatalogFile(query.companyId, owner, file.id, signal),
      };
    }
    const files = new RecordAttachmentsApi(client, 'permit_documents', query.permitId, 'documents', true, 'main');
    return {
      ...documentActions(client, file, {
        collection: 'permit_documents',
        recordId: query.permitId,
        attachmentId: file.id,
      }),
      name: file.title,
      size: file.file_size,
      load: (signal) => files.open(file.id, signal),
    };
  }
  return (
    <>
      <DocumentsCatalogList
        fileList
        extraFolders={extraFolders}
        api={api}
        query={query}
        open={(file) => {
          const source = target(file);
          if (source && !openDocumentTab(source)) setPreview(source);
        }}
        download={async (file) => {
          try {
            const source = target(file);
            if (source) await downloadDocument(source);
          } catch (reason) {
            message.error(getDocumentErrorText(reason, 'Не удалось скачать документ.'));
          }
        }}
      />
      {preview && <DocumentPreviewDialog file={preview} onClose={() => setPreview(undefined)} />}
    </>
  );
}

export function CompanyFilesBlock({
  root,
  readOnly = false,
  openInWindow = false,
}: {
  root?: CatalogNode;
  readOnly?: boolean;
  openInWindow?: boolean;
}) {
  const [open, setOpen] = useState(false);
  if (!root) return <Alert showIcon type="info" message="Проверьте настройки блока или сохраните запись." />;
  const browser =
    root.type === 'catalog' ? (
      <CompanyFileWindows
        readOnly={readOnly}
        renderCompany={(company) => <CatalogBrowser root={{ type: 'company', company }} readOnly={readOnly} />}
      />
    ) : (
      <CatalogBrowser key={JSON.stringify(root)} root={root} readOnly={readOnly} />
    );
  if (!openInWindow) return browser;

  return (
    <>
      <Button icon={<FolderOutlined />} onClick={() => setOpen(true)}>
        Открыть файловый менеджер
      </Button>
      <Modal
        open={open}
        title="Файловый менеджер"
        onCancel={() => setOpen(false)}
        footer={null}
        width={root.type === 'catalog' ? '94vw' : 880}
        destroyOnClose
      >
        {browser}
      </Modal>
    </>
  );
}

function CatalogBrowser({ root, readOnly }: { root: CatalogNode; readOnly: boolean }) {
  const apiClient = useAPIClient();
  const api = useMemo(() => new DocumentsCatalogApi(apiClient), [apiClient]);
  const documentsApi = useMemo(() => new ProcessDocumentsApi(apiClient), [apiClient]);
  const panel = React.useContext(CompanyWindowContext);
  const archive = useDocumentArchive();
  const openArchive = panel?.openArchive ?? archive.open;
  const [path, setPath] = useState<CatalogNode[]>(panel?.location?.path ?? [root]);
  const [editing, setEditing] = useState<{ company?: CatalogItem; section?: DocumentSection }>();
  const [ownerEditor, setOwnerEditor] = useState<{ scope: DocumentRequestScope; title: string }>();
  const [companyAtRoot, setCompanyAtRoot] = useState(true);
  const [toolbarTarget, setToolbarTarget] = useState<HTMLDivElement | null>(null);
  const [revision, setRevision] = useState(0);
  const [filesRevision, setFilesRevision] = useState(0);
  const [searchText, setSearchText] = useState('');
  const [initialFolderId, setInitialFolderId] = useState<string | undefined>(panel?.location?.folderId);
  const [locationChange, setLocationChange] = useState(0);
  const [folder, setFolder] = useState<CatalogFolderLocation>();
  const navigation = React.useRef(0);
  const showSearch = searchText.trim().length > 0;
  const [access, setAccess] = useState<{ key: string; permissions?: SectionPermissions; error?: string }>();
  const node = path[path.length - 1];
  const companyId =
    panel && root.type === 'company' ? root.company.id : node.type === 'company' ? node.company.id : undefined;
  const settingsAvailable = node.type === 'catalog' || node.type === 'company';
  const accessKey = `${companyId ?? 'all'}:${revision}`;
  const sections = panel && root.type === 'company' ? root.company.visibleSections : undefined;
  const currentAccess =
    sections && panel
      ? {
          permissions: {
            sections: Object.fromEntries(sections.map((key) => [key, true])) as SectionPermissions['sections'],
            canManageAccess: panel.canManage,
          },
          error: undefined,
        }
      : access?.key === accessKey
        ? access
        : undefined;

  useEffect(() => {
    if (sections) return;
    let active = true;
    documentsApi
      .sectionPermissions(companyId)
      .then((permissions) => {
        if (active) setAccess({ key: accessKey, permissions });
      })
      .catch((reason) => {
        if (active) setAccess({ key: accessKey, error: getDocumentErrorText(reason, 'Не удалось проверить доступ.') });
      });
    return () => {
      active = false;
    };
  }, [documentsApi, companyId, accessKey, sections]);

  const refreshSearch = React.useCallback(() => setFilesRevision((previous) => previous + 1), []);
  const refreshAccess = React.useCallback(() => {
    if (panel) panel.onAccessChanged();
    else {
      setRevision((previous) => previous + 1);
      refreshSearch();
    }
  }, [panel, refreshSearch]);

  function navigate(nextPath: CatalogNode[], folderId?: string) {
    navigation.current += 1;
    setCompanyAtRoot(!folderId);
    setFolder(undefined);
    setInitialFolderId(folderId);
    setLocationChange((previous) => previous + 1);
    setSearchText('');
    setPath(nextPath);
  }

  async function openSearchFolder(file: CatalogSearchHit) {
    const currentNavigation = ++navigation.current;
    try {
      const location = await searchLocation(api, root, file);
      if (currentNavigation === navigation.current) navigate(location.path, location.folderId);
    } catch (reason) {
      if (currentNavigation === navigation.current) {
        message.error(getDocumentErrorText(reason, 'Не удалось открыть папку.'));
      }
    }
  }

  const searchRequest = {
    query: searchText.trim(),
    includeFolders: true,
    path: path.filter((entry) => entry.type !== 'catalog').map(catalogNodeKey),
    folderId: folder
      ? folder.id
      : initialFolderId ?? (node.type === 'corporate' && node.folderId != null ? String(node.folderId) : undefined),
  };
  const archivePath = [...searchRequest.path];
  if (root.type === 'permits') archivePath.unshift('company:' + root.company.id);
  if (root.type === 'run' && root.company) archivePath[0] += ':' + root.company.id;
  const breadcrumbs = [
    ...path.map((entry, index) => ({ title: title(entry), open: () => navigate(path.slice(0, index + 1)) })),
    ...(folder?.breadcrumbs ?? []),
  ];

  const backRef = useFolderBack(showSearch ? () => setSearchText('') : breadcrumbs.at(-2)?.open);
  return (
    <div ref={backRef} className={panel ? 'company-browser' : undefined}>
      {archive.dialog}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, width: '100%', height: '100%' }}>
        <div
          style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}
        >
          <nav
            aria-label="Путь к документам"
            style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', minWidth: 0 }}
          >
            {panel && breadcrumbs.length > 1 && (
              <Button
                aria-label="Назад"
                size="small"
                type="text"
                icon={<ArrowLeftOutlined />}
                onClick={breadcrumbs.at(-2)?.open}
              />
            )}
            <Space wrap size={4}>
              {breadcrumbs.map((crumb, index) => (
                <React.Fragment key={index}>
                  {index > 0 ? <span aria-hidden="true">/</span> : null}
                  {index === breadcrumbs.length - 1 ? (
                    <Typography.Text strong aria-current="page">
                      {panel && !index ? 'Главная' : crumb.title}
                    </Typography.Text>
                  ) : (
                    <Button type="link" size="small" onClick={crumb.open}>
                      {panel && !index ? 'Главная' : crumb.title}
                    </Button>
                  )}
                </React.Fragment>
              ))}
            </Space>
          </nav>
          {!panel && (
            <div
              role="group"
              aria-label="Действия файлового менеджера"
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                justifyContent: 'flex-end',
                alignItems: 'center',
                gap: 8,
                minWidth: 0,
                maxWidth: '100%',
                marginInlineStart: 'auto',
              }}
            >
              <Input
                prefix={<SearchOutlined />}
                aria-label="Поиск по файлам"
                placeholder={folder?.isCargoOrder ? 'В заказе поиск недоступен' : 'Поиск по файлам'}
                disabled={folder?.isCargoOrder}
                value={searchText}
                style={{ width: 220, maxWidth: '100%' }}
                maxLength={catalogSearchMaxLength}
                allowClear
                onChange={(event) => {
                  navigation.current += 1;
                  setSearchText(event.target.value);
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') {
                    event.stopPropagation();
                    navigation.current += 1;
                    setSearchText('');
                  }
                }}
              />
              {currentAccess?.permissions?.canManageAccess &&
                !readOnly &&
                settingsAvailable &&
                (node.type !== 'company' || companyAtRoot) && (
                  <Button
                    icon={<LockOutlined />}
                    onClick={() => setEditing({ company: node.type === 'company' ? node.company : undefined })}
                  >
                    Права на документы
                  </Button>
                )}
              <div ref={setToolbarTarget} style={{ display: 'contents' }} />
            </div>
          )}
        </div>
        {ownerEditor && (
          <DocumentOwnerFoldersAccessDialog
            api={documentsApi}
            {...ownerEditor}
            onClose={() => setOwnerEditor(undefined)}
            onSaved={refreshAccess}
          />
        )}
        {editing && (
          <DocumentSectionAccessDialog
            api={documentsApi}
            company={editing.company}
            initialSection={editing.section}
            onClose={() => setEditing(undefined)}
            onSaved={refreshAccess}
          />
        )}
        {node.type === 'company' && currentAccess?.error ? (
          <Alert
            type="error"
            showIcon
            message={currentAccess.error}
            action={<Button onClick={() => setRevision((previous) => previous + 1)}>Повторить</Button>}
          />
        ) : (
          <div className={panel ? 'company-files-area' : undefined} hidden={showSearch}>
            <DocumentCatalogContext.Provider
              value={{
                initialFolderId,
                onDocumentsChanged: panel?.onDocumentsChanged ?? refreshSearch,
                onAccessChanged: refreshAccess,
                onFolderLocationChange: setFolder,
                path: path.map(title),
                downloadFolder:
                  root.type === 'corporate' ? undefined : (...keys) => openArchive([...archivePath, ...keys]),
                manageAccess: !readOnly,
                toolbarTarget: panel?.toolbar ?? toolbarTarget,
                onCompanyFolderLocationChange: setCompanyAtRoot,
              }}
            >
              <Contents
                key={locationChange}
                api={api}
                node={node}
                readOnly={readOnly}
                editOwner={
                  !readOnly && currentAccess?.permissions?.canManageAccess
                    ? (scope, title) => setOwnerEditor({ scope, title })
                    : undefined
                }
                editSections={
                  !readOnly && currentAccess?.permissions?.canManageAccess
                    ? (company, section) => setEditing({ company, section })
                    : undefined
                }
                permissions={currentAccess?.permissions}
                open={(entry) => navigate([...path, entry])}
              />
            </DocumentCatalogContext.Provider>
          </div>
        )}
        {showSearch &&
          (searchRequest.query.length < catalogSearchMinLength ? (
            <Typography.Text type="secondary">Введите хотя бы {catalogSearchMinLength} символа.</Typography.Text>
          ) : (
            <CatalogFileSearchResults
              key={JSON.stringify([searchRequest, folder?.isVirtual, revision, filesRevision])}
              api={documentsApi}
              catalog={api}
              request={searchRequest}
              isVirtual={folder?.isVirtual === true}
              openArchive={openArchive}
              openFolder={openSearchFolder}
            />
          ))}
      </div>
    </div>
  );
}
