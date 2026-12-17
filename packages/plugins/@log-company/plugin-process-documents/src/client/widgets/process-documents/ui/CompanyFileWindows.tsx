/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { DocumentIntegrityDialog } from './DocumentIntegrityDialog';
import React, { createContext, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Button, Dropdown, Empty, Input, Spin, Typography, message } from 'antd';
import {
  ArrowLeftOutlined,
  DownOutlined,
  FullscreenExitOutlined,
  FullscreenOutlined,
  LockOutlined,
  RightOutlined,
  SearchOutlined,
} from '@ant-design/icons';
import { useAPIClient } from '@nocobase/client';
import {
  catalogPageSize,
  DocumentsCatalogApi,
  ProcessDocumentsApi,
  getDocumentErrorText,
  type CatalogItem,
} from '../../../entities/process-document';
import {
  catalogSearchMaxLength,
  catalogSearchMinLength,
  type CatalogNode,
  type CatalogSearchHit,
} from '../../../../contracts/documentCatalog';
import { DocumentSectionAccessDialog } from './DocumentSectionAccessDialog';
import { CatalogFileSearchResults, searchLocation } from './CatalogFileSearchResults';
import { CompanyStatus } from './CompanySearchResults';
import { companyWindowsClass } from './companyWindowsStyles';
import { useDocumentsTheme } from './styles';

interface WindowLocation {
  path: CatalogNode[];
  folderId?: string;
  revision: number;
}

export const CompanyWindowContext = createContext<{
  location?: WindowLocation;
  toolbar: HTMLElement | null;
  canManage: boolean;
  onAccessChanged: () => void;
  onDocumentsChanged: () => void;
} | null>(null);

function CompanyWindow({
  company,
  wide,
  toggle,
  edit,
  children,
  ...context
}: {
  company: CatalogItem;
  wide: boolean;
  toggle: () => void;
  edit?: () => void;
  location?: WindowLocation;
  onAccessChanged: () => void;
  onDocumentsChanged: () => void;
  children: React.ReactNode;
}) {
  const [folded, setFolded] = useState(false);
  const [toolbar, setToolbar] = useState<HTMLDivElement | null>(null);
  const collapsed = !wide && folded;
  const expandLabel = wide ? 'Все компании' : 'Развернуть ' + company.title;
  return (
    <section className="company-window" aria-label={company.title}>
      <Dropdown
        disabled={!edit}
        trigger={['contextMenu']}
        menu={{
          items: [{ key: 'access', label: 'Права папки', icon: <LockOutlined aria-hidden="true" />, onClick: edit }],
        }}
      >
        <div className="company-title">
          {wide ? (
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
            <Button
              type="text"
              size="small"
              aria-label={expandLabel}
              title={expandLabel}
              icon={wide ? <FullscreenExitOutlined aria-hidden="true" /> : <FullscreenOutlined aria-hidden="true" />}
              onClick={toggle}
            />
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
}: {
  readOnly: boolean;
  renderCompany: (company: CatalogItem) => React.ReactNode;
}) {
  const client = useAPIClient();
  const catalog = useMemo(() => new DocumentsCatalogApi(client), [client]);
  const documents = useMemo(() => new ProcessDocumentsApi(client), [client]);
  const style = useDocumentsTheme();
  const [companies, setCompanies] = useState<CatalogItem[]>();
  const [checking, setChecking] = useState(false);
  const [canManage, setCanManage] = useState(false);
  const [editing, setEditing] = useState<{ company?: CatalogItem }>();
  const [error, setError] = useState<string>();
  const [revision, setRevision] = useState(0);
  const [filesRevision, setFilesRevision] = useState(0);
  const [opened, setOpened] = useState({ active: true, inactive: false });
  const [visitedInactive, setVisitedInactive] = useState(false);
  const [wide, setWide] = useState<string>();
  const [locations, setLocations] = useState<Record<string, WindowLocation>>({});
  const [text, setText] = useState('');
  const [visitedCompany, setVisitedCompany] = useState<string>();
  const visiting = !!visitedCompany;
  const navigation = useRef(0);
  const query = text.trim();
  const searching = !!query && !visiting;
  const onAccessChanged = useCallback(() => setRevision((value) => value + 1), []);
  const onDocumentsChanged = useCallback(() => setFilesRevision((value) => value + 1), []);

  useEffect(() => {
    let current = true;
    let loading = false;
    async function refresh() {
      if (loading || document.hidden) return;
      loading = true;
      try {
        const { canManageAccess } = await documents.sectionPermissions();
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
        const next = Array.from(rows.values());
        setCompanies((previous) => (JSON.stringify(previous) === JSON.stringify(next) ? previous : next));
        setError(undefined);
        setWide((id) => (id && rows.has(id) ? id : undefined));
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
  }, [catalog, documents, revision, readOnly]);

  useEffect(
    () => () => {
      navigation.current++;
    },
    [],
  );

  function changeQuery(value: string) {
    navigation.current++;
    setText(value);
    setVisitedCompany(undefined);
  }

  async function openLocation(file: CatalogSearchHit) {
    const home = file.nodes[0];
    if (home?.type !== 'company') return;
    const id = String(home.company.id);
    const request = ++navigation.current;
    try {
      const location = await searchLocation(catalog, home, file);
      if (navigation.current !== request) return;
      setLocations((previous) => ({ ...previous, [id]: { ...location, revision: request } }));
      setVisitedCompany(id);
    } catch (reason) {
      if (navigation.current === request) message.error(getDocumentErrorText(reason, 'Не удалось открыть папку.'));
    }
  }

  const focused = companies?.find((company) => String(company.id) === (visitedCompany ?? wide));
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
        <div className={'companies-grid' + (focused ? ' is-wide' : '')} hidden={hidden}>
          {!rows.length && <Typography.Text type="secondary">Компаний нет</Typography.Text>}
          {rows.map((company) => {
            const id = String(company.id);
            const location = locations[id];
            if (key === 'inactive' && !visitedInactive && !location && focused !== company) return null;
            return (
              <div key={id} hidden={!!focused && focused !== company}>
                <CompanyWindow
                  company={company}
                  wide={focused === company}
                  toggle={() => {
                    if (focused) {
                      setOpened((previous) => ({ ...previous, [key]: true }));
                      if (key === 'inactive') setVisitedInactive(true);
                    }
                    setWide(focused ? undefined : id);
                    if (visiting) changeQuery('');
                  }}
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
      <div className="companies-header">
        <Typography.Text strong style={{ fontSize: 18, marginInlineEnd: 'auto' }}>
          Файлы
        </Typography.Text>
        {visiting && (
          <Button icon={<ArrowLeftOutlined aria-hidden="true" />} onClick={() => setVisitedCompany(undefined)}>
            К результатам поиска
          </Button>
        )}
        <Input
          prefix={<SearchOutlined aria-hidden="true" />}
          aria-label="Поиск по файлам"
          placeholder="Поиск по файлам, папкам и компаниям"
          value={text}
          allowClear
          style={{ width: 340, maxWidth: '100%' }}
          maxLength={catalogSearchMaxLength}
          onChange={(event) => changeQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.stopPropagation();
              changeQuery('');
            }
          }}
        />
        {canManage && <Button onClick={() => setChecking(true)}>Проверка документов</Button>}
        {canManage && (
          <Button icon={<LockOutlined aria-hidden="true" />} onClick={() => setEditing({})}>
            Права на документы
          </Button>
        )}
      </div>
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
          onClose={() => setEditing(undefined)}
          onSaved={onAccessChanged}
        />
      )}
      {error ? (
        <Alert showIcon type="error" message={error} action={<Button onClick={onAccessChanged}>Повторить</Button>} />
      ) : !companies ? (
        <Spin />
      ) : !companies.length ? (
        <Empty description="Нет доступных компаний" />
      ) : (
        <>
          <div hidden={searching}>
            {group('active', 'Активные компании')}
            {group('inactive', 'Неактивные компании')}
          </div>
          {!!query && (
            <div hidden={!searching}>
              {query.length < catalogSearchMinLength ? (
                <Typography.Text type="secondary">Введите хотя бы {catalogSearchMinLength} символа.</Typography.Text>
              ) : (
                <CatalogFileSearchResults
                  key={JSON.stringify([query, revision, filesRevision])}
                  request={{ query, path: [], includeFolders: true }}
                  companies={companies}
                  api={documents}
                  catalog={catalog}
                  isVirtual={false}
                  openFolder={openLocation}
                />
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
