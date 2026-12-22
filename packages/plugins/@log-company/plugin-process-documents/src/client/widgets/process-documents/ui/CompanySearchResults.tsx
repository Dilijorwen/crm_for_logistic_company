/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React, { useMemo, useState } from 'react';
import {
  AppstoreOutlined,
  BankOutlined,
  FileOutlined,
  FolderOpenOutlined,
  FolderOutlined,
  UnorderedListOutlined,
} from '@ant-design/icons';
import { Button, Dropdown, Empty, Spin, Tag, Typography, type MenuProps } from 'antd';
import {
  catalogNodeKey,
  catalogNodeTitle,
  type CatalogItem,
  type CatalogNode,
  type CatalogSearchHit,
} from '../../../../contracts/documentCatalog';
import { formatSize } from '../model/uploadSelection';
import {
  CompanyDownloadButton,
  DocumentActionsButton,
  companyActionsMenu,
  downloadAction,
} from './DocumentActionsButton';

export function CompanyStatus({ company }: { company: CatalogItem }) {
  return company.isActive === false ? <Tag>Неактивная</Tag> : <Tag color="success">Активная</Tag>;
}

export function archiveHitPath(file: CatalogSearchHit) {
  const keys = file.nodes.map(catalogNodeKey);
  const root = file.nodes[0];
  if (root?.type === 'corporate' && root.companyArea === 'company') keys[0] = 'company:' + root.company.id;
  return [...keys, ...file.folders.map(({ id }) => 'folder:' + id)];
}

function groupMatches(companies: CatalogItem[], results: CatalogSearchHit[], query: string) {
  const groups = new Map<string, CatalogSearchHit[]>();
  const terms = query
    .toLowerCase()
    .split(/[\s/]+/)
    .filter(Boolean);
  for (const company of companies) {
    const matches: CatalogSearchHit[] = [];
    groups.set(String(company.id), matches);
    const home: CatalogNode = { type: 'company', company };
    const add = (node: CatalogNode) => {
      const title = catalogNodeTitle(node);
      const full = (company.title + ' ' + title).toLowerCase();
      if (!terms.some((term) => title.toLowerCase().includes(term)) || !terms.every((term) => full.includes(term)))
        return;
      matches.push({
        id: node.type,
        title,
        nodes: node === home ? [home] : [home, node],
        folders: [],
        target: { kind: 'folder' },
      });
    };
    add(home);
    for (const section of company.visibleSections ?? []) {
      if (section === 'permits' || section === 'contracts') add({ type: section, company });
    }
  }
  for (const entry of results) {
    for (const location of [entry, ...(entry.otherCompanies ?? [])]) {
      const root = location.nodes[0];
      if (root?.type === 'company') groups.get(String(root.company.id))?.push({ ...entry, ...location });
    }
  }
  return companies
    .map((company) => ({ company, hits: groups.get(String(company.id)) ?? [] }))
    .filter(({ hits }) => hits.length)
    .sort((a, b) => Number(a.company.isActive === false) - Number(b.company.isActive === false));
}

const filters = { all: 'Все', ved: 'ВЭД', active: 'Активные', inactive: 'Неактивные' } as const;

export function CompanySearchResults({
  companies,
  query,
  results,
  loading,
  incomplete,
  openFolder,
  openArchive,
  previewFile,
  downloadFile,
}: {
  companies: CatalogItem[];
  results: CatalogSearchHit[];
  query: string;
  loading: boolean;
  incomplete: boolean;
  openFolder: (file: CatalogSearchHit) => void;
  openArchive?: (path: string[]) => void;
  previewFile: (file: CatalogSearchHit) => void;
  downloadFile: (file: CatalogSearchHit) => void;
}) {
  const [filter, setFilter] = useState<keyof typeof filters>('all');
  const [grid, setGrid] = useState(false);
  const all = useMemo(() => groupMatches(companies, results, query), [companies, results, query]);
  const groups = all.filter(
    ({ company }) => filter === 'all' || (filter !== 'ved' && (filter === 'inactive') === (company.isActive === false)),
  );
  const vedHits = results.filter((file) => file.nodes[0]?.type === 'ved');
  const ved = filter === 'all' || filter === 'ved' ? vedHits : [];
  const count = groups.reduce((sum, group) => sum + group.hits.length, ved.length);

  function row(file: CatalogSearchHit, company?: CatalogItem) {
    const folder = file.target.kind === 'folder';
    const home = folder && file.id === 'company';
    const path = [...file.nodes.slice(1).map(catalogNodeTitle), ...file.folders.map((item) => item.title)];
    if (folder) path.pop();
    const download = folder
      ? openArchive && (() => openArchive(archiveHitPath(file)))
      : file.canDownload !== false && (() => downloadFile(file));
    const menu: MenuProps = {
      items: [
        {
          key: 'open',
          label: folder ? 'Открыть' : 'Открыть папку',
          icon: <FolderOpenOutlined aria-hidden="true" />,
          onClick: () => openFolder(file),
        },
        ...(download ? [downloadAction(download)] : []),
      ],
    };
    return (
      <Dropdown key={[company?.id ?? 'ved', file.target.kind, file.id].join('/')} menu={menu} trigger={['contextMenu']}>
        <div className="company-hit">
          <div>
            <Button
              type="text"
              className="company-hit-name"
              title={file.title}
              icon={
                home ? (
                  <BankOutlined aria-hidden="true" />
                ) : folder ? (
                  <FolderOutlined aria-hidden="true" />
                ) : (
                  <FileOutlined aria-hidden="true" />
                )
              }
              onClick={() => previewFile(file)}
            >
              {file.title}
            </Button>
            {!home && (
              <Button type="link" className="company-hit-path" onClick={() => openFolder(file)}>
                {path.join(' / ') || 'Главная'}
              </Button>
            )}
          </div>
          {!grid && (
            <div className="company-hit-owner">
              <span>{company?.title ?? 'ВЭД'}</span>
              {company && <CompanyStatus company={company} />}
            </div>
          )}
          <Typography.Text type="secondary">
            {file.file_size == null ? '—' : formatSize(file.file_size)}
          </Typography.Text>
          <DocumentActionsButton menu={menu} label={'Действия: ' + file.title} />
        </div>
      </Dropdown>
    );
  }

  return (
    <section aria-label="Результаты поиска" aria-busy={loading}>
      <div className="companies-header">
        <div role="group" aria-label="Раздел и статус компании" className="companies-filters">
          {(Object.keys(filters) as Array<keyof typeof filters>)
            .filter((key) => key !== 'ved' || vedHits.length)
            .map((key) => (
              <Button
                key={key}
                type={filter === key ? 'primary' : 'text'}
                aria-pressed={filter === key}
                onClick={() => setFilter(key)}
              >
                {filters[key]}
              </Button>
            ))}
        </div>
        {loading ? (
          <Spin size="small" />
        ) : (
          <Typography.Text role="status" type="secondary">
            {incomplete ? 'Показано' : 'Найдено'} {count} · Компаний {groups.length}
          </Typography.Text>
        )}
        <div role="group" aria-label="Вид результатов" style={{ marginInlineStart: 'auto' }}>
          <Button
            type={grid ? 'text' : 'default'}
            icon={<UnorderedListOutlined aria-hidden="true" />}
            aria-pressed={!grid}
            title="Список"
            aria-label="Список"
            onClick={() => setGrid(false)}
          />
          <Button
            type={grid ? 'default' : 'text'}
            icon={<AppstoreOutlined aria-hidden="true" />}
            aria-pressed={grid}
            title="Окна компаний"
            aria-label="Окна компаний"
            onClick={() => setGrid(true)}
          />
        </div>
      </div>
      {!count ? (
        !loading && (
          <Empty description={incomplete ? 'В этой части выдачи нет совпадений' : 'Ничего не найдено'}>
            {!!(all.length || vedHits.length) && (
              <Button onClick={() => setFilter('all')}>Показать все результаты</Button>
            )}
          </Empty>
        )
      ) : grid ? (
        <div className="companies-grid">
          {!!ved.length && (
            <section className="company-window">
              <div className="company-title">
                <Typography.Text strong>ВЭД</Typography.Text>
              </div>
              <div className="company-hit-list">{ved.map((file) => row(file))}</div>
            </section>
          )}
          {groups.map(({ company, hits }) => {
            const download = openArchive && (() => openArchive([catalogNodeKey({ type: 'company', company })]));
            const menu = download && companyActionsMenu(download);
            return (
              <section key={company.id} className="company-window">
                <Dropdown disabled={!menu} menu={menu} trigger={['contextMenu']}>
                  <div className="company-title">
                    <Typography.Text strong>{company.title}</Typography.Text>
                    <CompanyStatus company={company} />
                    {download && (
                      <div className="company-tools">
                        <CompanyDownloadButton title={company.title} onClick={download} />
                      </div>
                    )}
                  </div>
                </Dropdown>
                <div className="company-hit-list">{hits.map((file) => row(file, company))}</div>
              </section>
            );
          })}
        </div>
      ) : (
        <div className="company-hit-list">
          <div className="company-hit company-hit-heading">
            <span>Название и путь</span>
            <span>Раздел или компания</span>
            <span>Размер</span>
          </div>
          {ved.map((file) => row(file))}
          {groups.flatMap(({ hits, company }) => hits.map((file) => row(file, company)))}
        </div>
      )}
    </section>
  );
}
