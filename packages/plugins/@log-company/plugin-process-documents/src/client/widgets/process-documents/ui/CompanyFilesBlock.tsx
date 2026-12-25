/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { useDocumentSharing } from './useDocumentSharing';
import React, { useEffect, useMemo, useState } from 'react';
import { useAPIClient } from '@nocobase/client';
import { useDocumentAccess } from '../model/useDocumentAccess';
import { Alert, Button, Modal, Spin, Typography, message } from 'antd';
import { FolderOutlined, LockOutlined } from '@ant-design/icons';
import {
  DocumentsCatalogApi,
  ProcessDocumentsApi,
  catalogAttachmentTarget,
  recordAttachmentTarget,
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
import { openDocumentTab, DocumentPreviewDialog, downloadWithFeedback } from './DocumentPreviewDialog';
import { useDocumentArchive } from './DocumentArchiveDialog';
import type { DocumentPreviewTarget } from './DocumentPreviewDialog';
import { CompanyFileWindows, CompanyWindowContext } from './CompanyFileWindows';
import type { ExtraDocumentFolder } from './DocumentsList';
import { CatalogFileSearchResults, CatalogSearchInput } from './CatalogFileSearchResults';
import { useCatalogSearchNavigation, type CatalogSearchLocation } from '../model/useCatalogSearchNavigation';
import {
  catalogNodeKey,
  catalogNodeTitle as title,
  type CatalogNode,
  type CatalogSearchHit,
} from '../../../../contracts/documentCatalog';
import { catalogAttachmentsChanged } from '../model/formDocumentDraft';
import { useFolderBack } from '../model/useFolderBack';
import { DocumentCatalogContext } from './DocumentCatalogContext';

export type { CatalogNode } from '../../../../contracts/documentCatalog';

type RenderBranch = (node: CatalogNode) => React.ReactNode;

function useCatalogFolderActions(renderBranch: RenderBranch) {
  const { downloadFolder, sizes, initialNodeKey } = React.useContext(DocumentCatalogContext) ?? {};
  function permitSize(group: CatalogFolder): number {
    let bytes = 0;
    for (const id of group.attachments ?? []) bytes += sizes?.['permit:' + id] ?? 0;
    for (const child of group.children ?? []) bytes += permitSize(child);
    return bytes;
  }
  function size(node?: CatalogNode) {
    if (!node) return;
    if (node.type === 'processGroup' || node.type === 'runGroup') return node.folder.file_size;
    if (node.type === 'shipment') return node.shipment.file_size;
    if (node.type === 'run') return node.run.file_size;
    if (node.type === 'permitGroup') return sizes && permitSize(node.folder);
    return sizes?.[catalogNodeKey(node)];
  }
  function folder(node: CatalogNode) {
    return {
      file_size: size(node),
      children: renderBranch(node),
      initiallyExpanded: catalogNodeKey(node) === initialNodeKey,
      download: downloadFolder && (() => downloadFolder(catalogNodeKey(node))),
    };
  }
  function rows(getNode: (item: CatalogItem) => CatalogNode | undefined) {
    return {
      folderSize: (item: CatalogItem) => size(getNode(item)),
      renderChildren: (item: CatalogItem) => {
        const node = getNode(item);
        return node && renderBranch(node);
      },
      initiallyExpanded: (item: CatalogItem) => {
        const node = initialNodeKey && getNode(item);
        return !!node && catalogNodeKey(node) === initialNodeKey;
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
  renderBranch,
  readOnly,
  permissions,
  editSections,
  editOwner,
  inProcess,
}: {
  inProcess: boolean;
  node: CatalogNode;
  api: DocumentsCatalogApi;
  renderBranch: RenderBranch;
  readOnly: boolean;
  permissions?: SectionPermissions;
  editOwner?: (scope: DocumentRequestScope, title: string) => void;
  editSections?: (company: CatalogItem, section?: DocumentSection) => void;
}) {
  const actions = useCatalogFolderActions(renderBranch);
  switch (node.type) {
    case 'catalog':
      return null;
    case 'company':
      return permissions ? (
        <CompanyHome
          company={node.company}
          permissions={permissions}
          readOnly={readOnly}
          renderBranch={renderBranch}
          editSections={editSections}
        />
      ) : (
        <Spin size="small" />
      );
    case 'contracts':
      return (
        <CatalogRows
          rows={[
            ...(permissions?.sections.contractsActive === false ||
            node.company.hiddenContractStatuses?.includes('contractsActive')
              ? []
              : [{ id: 'active', title: 'Действующий', author: 'Система' }]),
            ...(permissions?.sections.contractsInactive === false ||
            node.company.hiddenContractStatuses?.includes('contractsInactive')
              ? []
              : [{ id: 'inactive', title: 'Недействующий', author: 'Система' }]),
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
    case 'ved':
      return <ProcessYears api={api} renderBranch={renderBranch} />;
    case 'processGroup': {
      const nodes = [
        ...(node.folder.children ?? []).map((folder) => ({ type: 'processGroup' as const, folder })),
        ...(node.folder.items ?? []).map((run) => ({ type: 'run' as const, run })),
        ...(node.folder.cards ?? []).map((shipment) => ({ type: 'shipment' as const, shipment })),
      ];
      const byId = new Map(nodes.map((child) => [catalogNodeKey(child), child]));
      const members = node.folder.items || node.folder.cards;
      return (
        <CatalogRows
          rows={nodes.map((child) => {
            const item = child.type === 'run' ? child.run : child.type === 'shipment' ? child.shipment : child.folder;
            return { ...item, id: catalogNodeKey(child) };
          })}
          editAccess={
            members && editOwner
              ? ({ id }) => {
                  const child = byId.get(String(id));
                  if (child?.type === 'run') editOwner({ runId: child.run.id }, child.run.title);
                  if (child?.type === 'shipment') editOwner({ shipmentId: child.shipment.id }, child.shipment.title);
                }
              : undefined
          }
          {...actions.rows(({ id }) => byId.get(String(id)))}
        />
      );
    }
    case 'customs':
      return <StandardFolders api={api} company={node.company} kind="runs" renderBranch={renderBranch} />;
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
      if (inProcess)
        return (
          <RunDocuments
            runId={node.run.id}
            readOnly
            extraFolders={node.run.cards?.map((shipment) => ({
              ...shipment,
              id: 'shipment:' + shipment.id,
              author: 'Система',
              editAccess: editOwner && (() => editOwner({ shipmentId: shipment.id }, shipment.title)),
              ...actions.folder({ type: 'shipment', shipment }),
            }))}
          />
        );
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
      return <StandardFolders api={api} company={node.company} kind="permits" renderBranch={renderBranch} />;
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
          rows={node.folder.children ?? []}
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
  renderBranch,
  editSections,
}: {
  company: CatalogItem;
  permissions: SectionPermissions;
  editSections?: (company: CatalogItem, section?: DocumentSection) => void;
  readOnly: boolean;
  renderBranch: RenderBranch;
}) {
  const scope = useMemo(() => ({ companyId: company.id, companyArea: 'company' as const }), [company.id]);
  const actions = useCatalogFolderActions(renderBranch);
  const links = (['permits', 'contracts'] as const).filter((type) => permissions.sections[type]);
  const extraFolders = links.map((type) => {
    const node: CatalogNode = { type, company };
    return {
      id: `section:${type}`,
      node,
      title: title(node),
      ...actions.folder(node),
      editAccess: editSections && (() => editSections(company, type)),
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
      rows={extraFolders.map(({ id, title }) => ({ id, title, author: 'Система' }))}
      editAccess={editSections && ((row) => extraFolders.find(({ id }) => id === row.id)?.editAccess?.())}
      {...actions.rows((row) => extraFolders.find(({ id }) => id === row.id)?.node)}
    />
  );
}

function useCatalogGroups(api: DocumentsCatalogApi, ...[kind, companyId]: Parameters<DocumentsCatalogApi['folders']>) {
  const { initialGroups, filesRevision } = React.useContext(DocumentCatalogContext) ?? {};
  const [folders, setFolders] = useState(initialGroups);
  const [error, setError] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    // Переход из поиска уже загрузил и проверил эту ветку.
    if (initialGroups && !filesRevision && !attempt) return;
    let active = true;
    setError(undefined);
    const request = kind === 'processes' ? api.folders('processes') : api.folders(kind, companyId);
    request
      .then((result) => {
        if (active) setFolders(result);
      })
      .catch((reason) => {
        if (active) setError(getDocumentErrorText(reason, 'Не удалось открыть папку.'));
      });
    return () => {
      active = false;
    };
  }, [api, kind, companyId, attempt, initialGroups, filesRevision]);
  const status = error ? (
    <Alert
      showIcon
      type="error"
      message={error}
      action={<Button onClick={() => setAttempt(attempt + 1)}>Повторить</Button>}
    />
  ) : !folders ? (
    <Spin size="small" />
  ) : null;
  return { folders, status };
}

function ProcessYears({ api, renderBranch }: { api: DocumentsCatalogApi; renderBranch: RenderBranch }) {
  const { folders, status } = useCatalogGroups(api, 'processes');
  const actions = useCatalogFolderActions(renderBranch);
  if (!folders || status) return status;
  return (
    <CatalogRows
      rows={folders}
      {...actions.rows(({ id }) => {
        const folder = folders.find((item) => item.id === id);
        return folder && { type: 'processGroup', folder };
      })}
    />
  );
}

function StandardFolders({
  api,
  company,
  kind,
  renderBranch,
}: {
  api: DocumentsCatalogApi;
  company: CatalogItem;
  kind: 'runs' | 'permits';
  renderBranch: RenderBranch;
}) {
  const { folders, status } = useCatalogGroups(api, kind, company.id);
  const actions = useCatalogFolderActions(renderBranch);
  const permitsScope = useMemo(() => ({ companyId: company.id, companyArea: 'permits' as const }), [company.id]);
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
  const rows: CatalogItem[] = [...(folders ?? [])];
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
    if (query.kind === 'attachments') {
      return recordAttachmentTarget(client, file, { collection: 'permit_documents', recordId: query.permitId });
    }
    if (query.kind === 'contractAttachments') {
      return catalogAttachmentTarget(client, api, file, {
        collection: 'contracts',
        companyId: query.companyId,
        recordId: query.contractId,
      });
    }
    if (file.attachmentOwnerId === undefined) return;
    return catalogAttachmentTarget(client, api, file, {
      collection: 'permit_documents',
      companyId: query.companyId,
      recordId: file.attachmentOwnerId,
    });
  }
  const sharing = useDocumentSharing(target);
  return (
    <>
      {sharing.dialog}
      <DocumentsCatalogList
        shareFile={sharing.action}
        fileList
        extraFolders={extraFolders}
        api={api}
        query={query}
        open={(file) => {
          const source = target(file);
          if (source && !openDocumentTab(source)) setPreview(source);
        }}
        download={(file) => downloadWithFeedback(target(file))}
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
  const role = useAPIClient().auth?.role;
  if (!root) return <Alert showIcon type="info" message="Проверьте настройки блока или сохраните запись." />;
  const browser =
    root.type === 'catalog' ? (
      <CompanyFileWindows
        key={role}
        readOnly={readOnly}
        renderVed={() => <CatalogBrowser root={{ type: 'ved' }} readOnly={readOnly} />}
        renderCompany={(company) => <CatalogBrowser root={{ type: 'company', company }} readOnly={readOnly} />}
      />
    ) : (
      <CatalogBrowser key={JSON.stringify([role, root])} root={root} readOnly={readOnly} />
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
  const [location, setLocation] = useState<CatalogSearchLocation | undefined>(panel?.location);
  const [editing, setEditing] = useState<{ company?: CatalogItem; section?: DocumentSection }>();
  const [ownerEditor, setOwnerEditor] = useState<{ scope: DocumentRequestScope; title: string }>();
  const [toolbarTarget, setToolbarTarget] = useState<HTMLDivElement | null>(null);
  const [revision, setRevision] = useState(0);
  const [filesRevision, setFilesRevision] = useState(0);
  const [searchText, setSearchText] = useState('');
  const navigation = useCatalogSearchNavigation(api, (text) => message.error(text));
  const showSearch = searchText.trim().length > 0;
  const companyId = root.type === 'company' ? root.company.id : undefined;
  const catalogCompanyId =
    'company' in root && root.type !== 'run' && root.type !== 'corporate' ? root.company.id : undefined;
  const [sizes, setSizes] = useState<Record<string, number>>();
  useEffect(() => {
    setSizes(undefined);
    if (catalogCompanyId === undefined) return;
    const controller = new AbortController();
    api
      .companySizes(catalogCompanyId, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setSizes(value);
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          console.warn(getDocumentErrorText(error, 'Не удалось получить размеры папок компании.'));
      });
    return () => controller.abort();
  }, [api, catalogCompanyId, filesRevision, revision]);
  const accessKey = `${companyId ?? 'all'}:${revision}`;
  const sections =
    panel && root.type === 'company'
      ? root.company.visibleSections
      : panel && root.type === 'ved'
        ? ['ved']
        : undefined;
  const loadAccess = React.useCallback(() => documentsApi.sectionPermissions(companyId), [documentsApi, companyId]);
  const access = useDocumentAccess(sections ? undefined : accessKey, loadAccess);
  const currentAccess =
    sections && panel
      ? {
          permissions: {
            sections: Object.fromEntries(sections.map((key) => [key, true])) as SectionPermissions['sections'],
            canManageAccess: panel.canManage,
          },
          error: undefined,
        }
      : access;

  const refreshSearch = React.useCallback(() => setFilesRevision((previous) => previous + 1), []);
  useEffect(() => {
    const bus = apiClient.app?.eventBus;
    if (!bus) return;
    const refresh = (event: Event) => {
      const owner = event instanceof CustomEvent ? event.detail : undefined;
      if (root.type === 'ved' && owner && !['shipments', 'transport_runs', 'cargo_orders'].includes(owner.resource))
        return;
      if (
        root.type === 'company' &&
        owner?.resource === 'our_companies' &&
        String(owner.id) !== String(root.company.id)
      )
        return;
      refreshSearch();
    };
    bus.addEventListener(catalogAttachmentsChanged, refresh);
    return () => bus.removeEventListener(catalogAttachmentsChanged, refresh);
  }, [apiClient, refreshSearch, root]);
  const onDocumentsChanged = React.useCallback(() => {
    refreshSearch();
    panel?.onDocumentsChanged();
  }, [panel, refreshSearch]);
  const refreshAccess = React.useCallback(() => {
    if (panel) panel.onAccessChanged();
    else {
      setLocation(undefined);
      setRevision((previous) => previous + 1);
      refreshSearch();
    }
  }, [panel, refreshSearch]);

  function changeQuery(value: string) {
    navigation.cancel();
    setSearchText(value);
  }

  function openSearchFolder(file: CatalogSearchHit) {
    return navigation.open(root, file, (target) => {
      setLocation(target);
      setSearchText('');
    });
  }

  const searchRequest = {
    query: searchText.trim(),
    includeFolders: true,
    path: [catalogNodeKey(root)],
    folderId: root.type === 'corporate' && root.folderId != null ? String(root.folderId) : undefined,
  };

  function renderBranch(path: CatalogNode[], target?: CatalogSearchLocation): React.ReactNode {
    const node = path[path.length - 1];
    const next = target?.path[path.length];
    const nextKey = next && catalogNodeKey(next);
    const archivePath = path.map(catalogNodeKey);
    if (root.type === 'permits') archivePath.unshift('company:' + root.company.id);
    if (root.type === 'run' && root.company) archivePath[0] += ':' + root.company.id;
    const canManageAccess = !readOnly && currentAccess?.permissions?.canManageAccess;
    return (
      <DocumentCatalogContext.Provider
        value={{
          path: path.map(title),
          initialNodeKey: nextKey,
          initialGroups: target?.groups,
          initialRowId:
            next?.type === 'contract'
              ? String(next.contract.id)
              : next?.type === 'shipment'
                ? String(next.shipment.id)
                : !next
                  ? target?.attachmentId
                  : undefined,
          initialFolderIds: !next ? target?.folderIds : undefined,
          sizes,
          filesRevision,
          onDocumentsChanged,
          onAccessChanged: refreshAccess,
          downloadFolder: root.type === 'corporate' ? undefined : (...keys) => openArchive([...archivePath, ...keys]),
          manageAccess: !readOnly,
          toolbarTarget: path.length === 1 ? panel?.toolbar ?? toolbarTarget : undefined,
        }}
      >
        <Contents
          api={api}
          node={node}
          inProcess={root.type === 'ved'}
          readOnly={readOnly}
          editOwner={canManageAccess ? (scope, title) => setOwnerEditor({ scope, title }) : undefined}
          editSections={canManageAccess ? (company, section) => setEditing({ company, section }) : undefined}
          permissions={currentAccess?.permissions}
          renderBranch={(child) =>
            renderBranch([...path, child], nextKey === catalogNodeKey(child) ? target : undefined)
          }
        />
      </DocumentCatalogContext.Provider>
    );
  }

  const backRef = useFolderBack(showSearch ? () => changeQuery('') : undefined);
  return (
    <div ref={backRef} className={panel ? 'company-browser' : undefined}>
      {archive.dialog}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, width: '100%', height: '100%' }}>
        {!panel && (
          <div
            style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}
          >
            <Typography.Text strong>{title(root)}</Typography.Text>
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
              <CatalogSearchInput placeholder="Поиск по файлам" value={searchText} width={220} onChange={changeQuery} />
              {currentAccess?.permissions?.canManageAccess && !readOnly && root.type === 'company' && (
                <Button icon={<LockOutlined />} onClick={() => setEditing({ company: root.company })}>
                  Права на документы
                </Button>
              )}
              <div ref={setToolbarTarget} style={{ display: 'contents' }} />
            </div>
          </div>
        )}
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
        {root.type === 'company' && currentAccess?.error ? (
          <Alert
            type="error"
            showIcon
            message={currentAccess.error}
            action={<Button onClick={() => setRevision((previous) => previous + 1)}>Повторить</Button>}
          />
        ) : (
          <div className={panel ? 'company-files-area' : undefined} hidden={showSearch}>
            <React.Fragment key={location?.revision}>{renderBranch([root], location)}</React.Fragment>
          </div>
        )}
        {showSearch && (
          <CatalogFileSearchResults
            key={JSON.stringify([searchRequest, revision, filesRevision])}
            api={documentsApi}
            catalog={api}
            request={searchRequest}
            isVirtual={false}
            openArchive={openArchive}
            openFolder={openSearchFolder}
          />
        )}
      </div>
    </div>
  );
}
