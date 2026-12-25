/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { DocumentIntegrityDialog } from './DocumentIntegrityDialog';
import React, { createContext, useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Button, Dropdown, Empty, Spin, Typography, message } from 'antd';
import {
  ArrowLeftOutlined,
  BankOutlined,
  DownOutlined,
  DownloadOutlined,
  FileProtectOutlined,
  LockOutlined,
  RightOutlined,
  TruckOutlined,
} from '@ant-design/icons';
import { useAPIClient } from '@nocobase/client';
import {
  catalogPageSize,
  DocumentsCatalogApi,
  ProcessDocumentsApi,
  getDocumentErrorText,
  type CatalogItem,
} from '../../../entities/process-document';
import { hasCompanyFiles, catalogNodeKey, type CatalogSearchHit } from '../../../../contracts/documentCatalog';
import { DocumentSectionAccessDialog } from './DocumentSectionAccessDialog';
import { CatalogFileSearchResults, CatalogSearchInput } from './CatalogFileSearchResults';
import { useCatalogSearchNavigation, type CatalogSearchLocation } from '../model/useCatalogSearchNavigation';
import { CompanyStatus } from './CompanySearchResults';
import { CompanyDownloadButton, companyActionsMenu } from './DocumentActionsButton';
import { useDocumentArchive } from './DocumentArchiveDialog';
import { catalogAttachmentsChanged } from '../model/formDocumentDraft';
import { companyWindowsClass } from './companyWindowsStyles';
import { useDocumentsTheme } from './styles';

export const CompanyWindowContext = createContext<{
  location?: CatalogSearchLocation;
  toolbar: HTMLElement | null;
  canManage: boolean;
  openArchive: (path: string[]) => void;
  onAccessChanged: () => void;
  onDocumentsChanged: () => void;
} | null>(null);

function CompanyWindow({
  company,
  fromSearch,
  edit,
  children,
  ...context
}: {
  company: CatalogItem;
  fromSearch: boolean;
  openArchive: (path: string[]) => void;
  edit?: () => void;
  location?: CatalogSearchLocation;
  onAccessChanged: () => void;
  onDocumentsChanged: () => void;
  children: React.ReactNode;
}) {
  const [folded, setFolded] = useState(false);
  const [toolbar, setToolbar] = useState<HTMLDivElement | null>(null);
  const collapsed = !fromSearch && folded;
  const download = () => context.openArchive([catalogNodeKey({ type: 'company', company })]);
  const menu = companyActionsMenu(download, edit);
  return (
    <section className="company-window" aria-label={company.title}>
      <Dropdown trigger={['contextMenu']} menu={menu}>
        <div className="company-title">
          {fromSearch ? (
            <>
              <Typography.Text strong>{company.title}</Typography.Text>
              <CompanyStatus company={company} />
            </>
          ) : (
            <Button
              type="text"
              className="company-fold"
              aria-label={company.title}
              aria-expanded={!collapsed}
              onClick={() => setFolded(!folded)}
              icon={collapsed ? <RightOutlined aria-hidden="true" /> : <DownOutlined aria-hidden="true" />}
            >
              <span title={company.title}>{company.title}</span>
            </Button>
          )}
          <div className="company-tools">
            {edit && (
              <Button
                type="text"
                size="small"
                title="Права на документы"
                aria-label={'Права на документы ' + company.title}
                icon={<LockOutlined aria-hidden="true" />}
                onClick={edit}
              />
            )}
            <CompanyDownloadButton title={company.title} onClick={download} />
          </div>
          <div hidden={collapsed} className="company-upload-tools" ref={setToolbar} />
        </div>
      </Dropdown>
      <div className="company-body" hidden={collapsed}>
        <CompanyWindowContext.Provider value={{ ...context, toolbar, canManage: !!edit }}>
          {children}
        </CompanyWindowContext.Provider>
      </div>
    </section>
  );
}

export function CompanyFileWindows({
  readOnly,
  renderCompany,
  renderVed,
}: {
  renderVed: () => React.ReactNode;
  readOnly: boolean;
  renderCompany: (company: CatalogItem) => React.ReactNode;
}) {
  const client = useAPIClient();
  const catalog = useMemo(() => new DocumentsCatalogApi(client), [client]);
  const documents = useMemo(() => new ProcessDocumentsApi(client), [client]);
  const style = useDocumentsTheme();
  const archive = useDocumentArchive();
  const [companies, setCompanies] = useState<CatalogItem[]>();
  const [showVed, setShowVed] = useState(false);
  const [visitedVed, setVisitedVed] = useState(false);
  const [vedAllowed, setVedAllowed] = useState(false);
  const [vedRevision, setVedRevision] = useState(0);
  const [checking, setChecking] = useState(false);
  const [canManage, setCanManage] = useState(false);
  const [editing, setEditing] = useState<{ company?: CatalogItem }>();
  const [error, setError] = useState<string>();
  const [revision, setRevision] = useState(0);
  const [filesRevision, setFilesRevision] = useState(0);
  const [opened, setOpened] = useState({ active: true, inactive: false });
  const [visitedInactive, setVisitedInactive] = useState(false);
  const [locations, setLocations] = useState<Record<string, CatalogSearchLocation>>({});
  const [text, setText] = useState('');
  const [visitedCompany, setVisitedCompany] = useState<string>();
  const visiting = !!visitedCompany;
  const navigation = useCatalogSearchNavigation(catalog, (text) => message.error(text));
  const query = text.trim();
  const searching = !!query && !visiting;
  const cancelSearch = navigation.cancel;
  const onAccessChanged = useCallback(() => {
    cancelSearch();
    setLocations({});
    setVisitedCompany(undefined);
    setRevision((value) => value + 1);
  }, [cancelSearch]);
  const onDocumentsChanged = useCallback(() => setFilesRevision((value) => value + 1), []);
  useEffect(() => {
    const bus = client.app?.eventBus;
    if (!bus) return;
    bus.addEventListener(catalogAttachmentsChanged, onDocumentsChanged);
    return () => bus.removeEventListener(catalogAttachmentsChanged, onDocumentsChanged);
  }, [client, onDocumentsChanged]);

  useEffect(() => {
    let current = true;
    let loading = false;
    let vedAccess: string | undefined;
    let previousRevision: string | undefined;
    async function refresh() {
      if (loading || document.hidden) return;
      loading = true;
      try {
        const { canManageAccess, sections, accessRevision } = await documents.sectionPermissions();
        if (!current) return;
        setCanManage(canManageAccess && !readOnly);
        const rows = new Map<string, CatalogItem>();
        for (let page = 1; current; page++) {
          const result = await catalog.list({ kind: 'companies' }, page);
          if (!current) return;
          for (const row of result.rows) rows.set(String(row.id), row);
          if (!result.rows.length || rows.size >= result.total || page * catalogPageSize >= result.total) break;
        }
        if (!current) return;
        const all = Array.from(rows.values());
        const vedCompanies = all
          .filter((row) => row.visibleSections?.includes('ved'))
          .map((row) => String(row.id))
          .sort();
        const nextVedAccess = JSON.stringify([!!sections.ved, vedCompanies]);
        if (previousRevision !== undefined && previousRevision !== accessRevision) {
          onAccessChanged();
        } else if (vedAccess !== undefined && vedAccess !== nextVedAccess) {
          cancelSearch();
          setLocations(({ ved, ...rest }) => rest);
          setVisitedCompany((id) => (id === 'ved' ? undefined : id));
          setVedRevision((value) => value + 1);
        }
        previousRevision = accessRevision;
        vedAccess = nextVedAccess;
        setVedAllowed(!!sections.ved || vedCompanies.length > 0);
        const next = all.filter(hasCompanyFiles);
        setCompanies((previous) => (JSON.stringify(previous) === JSON.stringify(next) ? previous : next));
        setError(undefined);
      } catch (reason) {
        if (current) setError(getDocumentErrorText(reason, 'Не удалось получить список компаний.'));
      } finally {
        loading = false;
      }
    }
    refresh();
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    const interval = window.setInterval(refresh, 60000);
    return () => {
      current = false;
      window.clearInterval(interval);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [catalog, documents, revision, readOnly, cancelSearch, onAccessChanged]);

  function changeQuery(value: string) {
    navigation.cancel();
    setText(value);
    setVisitedCompany(undefined);
  }

  async function openLocation(file: CatalogSearchHit) {
    const home = file.nodes[0];
    if (home?.type === 'catalog') {
      navigation.cancel();
      setVisitedCompany('catalog');
      return;
    }
    if (home?.type !== 'company' && home?.type !== 'ved') return;
    const id = home.type === 'ved' ? 'ved' : String(home.company.id);
    await navigation.open(home, file, (location) => {
      setLocations((previous) => ({ ...previous, [id]: location }));
      setVisitedCompany(id);
    });
  }

  const inVed = vedAllowed && (visiting ? visitedCompany === 'ved' : showVed || !companies?.length);
  useEffect(() => {
    if (inVed) setVisitedVed(true);
  }, [inVed]);
  const focused = companies?.find((company) => String(company.id) === visitedCompany);
  function group(key: 'active' | 'inactive', title: string) {
    const rows = companies?.filter((company) => (company.isActive !== false) === (key === 'active')) ?? [];
    const hidden = focused ? !rows.includes(focused) : !opened[key];
    return (
      <section hidden={!!focused && hidden}>
        {!focused && (
          <Button
            type="text"
            className="companies-group"
            aria-expanded={opened[key]}
            onClick={() => {
              if (key === 'inactive') setVisitedInactive(true);
              setOpened({ ...opened, [key]: !opened[key] });
            }}
            icon={opened[key] ? <DownOutlined aria-hidden="true" /> : <RightOutlined aria-hidden="true" />}
          >
            {title} <Typography.Text type="secondary">{rows.length}</Typography.Text>
          </Button>
        )}
        <div className={'companies-grid' + (focused ? ' is-search-location' : '')} hidden={hidden}>
          {!rows.length && <Typography.Text type="secondary">Компаний нет</Typography.Text>}
          {rows.map((company) => {
            const id = String(company.id);
            const location = locations[id];
            if (key === 'inactive' && !visitedInactive && !location && focused !== company) return null;
            return (
              <div key={id} hidden={!!focused && focused !== company}>
                <CompanyWindow
                  company={company}
                  fromSearch={focused === company}
                  openArchive={archive.open}
                  edit={canManage ? () => setEditing({ company }) : undefined}
                  location={location}
                  onAccessChanged={onAccessChanged}
                  onDocumentsChanged={onDocumentsChanged}
                >
                  <React.Fragment key={JSON.stringify([revision, location?.revision, company.visibleSections])}>
                    {renderCompany(company)}
                  </React.Fragment>
                </CompanyWindow>
              </div>
            );
          })}
        </div>
      </section>
    );
  }

  return (
    <div className={companyWindowsClass} style={style}>
      <div className="companies-header documents-topbar">
        <span className="documents-title">Файлы</span>
        <div role="group" aria-label="Разделы файлов" className="companies-filters" style={{ marginInlineEnd: 'auto' }}>
          {!!companies?.length && (
            <Button
              icon={<BankOutlined aria-hidden="true" />}
              aria-pressed={!inVed && !searching}
              type="text"
              onClick={() => {
                changeQuery('');
                setShowVed(false);
              }}
            >
              Компании
            </Button>
          )}
          {vedAllowed && (
            <Button
              icon={<TruckOutlined aria-hidden="true" />}
              aria-pressed={inVed && !searching}
              type="text"
              onClick={() => {
                changeQuery('');
                setShowVed(true);
              }}
            >
              ВЭД
            </Button>
          )}
        </div>
        {visiting && (
          <Button icon={<ArrowLeftOutlined aria-hidden="true" />} onClick={() => setVisitedCompany(undefined)}>
            К результатам поиска
          </Button>
        )}
        <CatalogSearchInput
          placeholder="Поиск по файлам, папкам и компаниям"
          value={text}
          width={340}
          onChange={changeQuery}
        />
        {canManage && (
          <Button
            aria-label="Проверка документов"
            title="Проверка документов"
            icon={<FileProtectOutlined aria-hidden="true" />}
            onClick={() => setChecking(true)}
          />
        )}
        {canManage && (
          <Button icon={<LockOutlined aria-hidden="true" />} onClick={() => setEditing({})}>
            Права на документы
          </Button>
        )}
      </div>
      {archive.dialog}
      {checking && canManage && (
        <DocumentIntegrityDialog
          api={documents}
          onClose={() => setChecking(false)}
          onChanged={() => {
            onAccessChanged();
            onDocumentsChanged();
          }}
        />
      )}
      {editing && (
        <DocumentSectionAccessDialog
          api={documents}
          company={editing.company}
          initialArea={inVed && !editing.company ? 'ved' : 'companies'}
          onClose={() => setEditing(undefined)}
          onSaved={onAccessChanged}
        />
      )}
      {error ? (
        <Alert showIcon type="error" message={error} action={<Button onClick={onAccessChanged}>Повторить</Button>} />
      ) : !companies ? (
        <Spin />
      ) : !companies.length && !vedAllowed ? (
        <Empty description="Нет доступных папок" />
      ) : (
        <>
          {vedAllowed && (inVed || visitedVed) && (
            <section hidden={searching || !inVed} className="company-window company-ved" aria-label="ВЭД">
              <div className="company-title">
                <TruckOutlined aria-hidden="true" />
                <Typography.Text strong>Документы ВЭД</Typography.Text>
                <div className="company-tools">
                  <Button
                    size="small"
                    type="text"
                    icon={<DownloadOutlined aria-hidden="true" />}
                    aria-label="Скачать документы ВЭД"
                    title="Скачать документы ВЭД"
                    onClick={() => archive.open(['ved'])}
                  />
                </div>
              </div>
              <div className="company-body">
                <CompanyWindowContext.Provider
                  value={{
                    canManage,
                    toolbar: null,
                    openArchive: archive.open,
                    onAccessChanged,
                    onDocumentsChanged,
                    location: locations.ved,
                  }}
                >
                  <React.Fragment key={JSON.stringify([revision, vedRevision, locations.ved?.revision])}>
                    {renderVed()}
                  </React.Fragment>
                </CompanyWindowContext.Provider>
              </div>
            </section>
          )}
          <div hidden={searching || inVed}>
            {group('active', 'Активные компании')}
            {group('inactive', 'Неактивные компании')}
          </div>
          {!!query && (
            <div hidden={!searching}>
              <CatalogFileSearchResults
                key={JSON.stringify([query, revision, vedRevision, filesRevision])}
                request={{ query, path: [], includeFolders: true }}
                companies={companies}
                api={documents}
                catalog={catalog}
                isVirtual={false}
                openArchive={archive.open}
                openFolder={openLocation}
              />
            </div>
          )}
        </>
      )}
    </div>
  );
}
