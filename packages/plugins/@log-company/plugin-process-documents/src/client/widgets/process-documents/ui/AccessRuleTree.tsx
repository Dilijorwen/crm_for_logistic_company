/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React, { useEffect, useMemo, useState } from 'react';
import { Button, Segmented, Select, Space, theme, Typography } from 'antd';
import { DownOutlined, FolderOpenOutlined, FolderOutlined, RightOutlined } from '@ant-design/icons';
import { documentPatternSections } from '../../../../contracts/processDocuments';
import {
  branchKey,
  journalTree,
  sectionId,
  type Journal,
  type JournalBranch,
  type JournalPlace,
} from '../model/permissionJournal';
import { type RuleSelection } from '../model/usePermissionJournal';

type Props = {
  journal: Journal;
  active: JournalPlace;
  selection: RuleSelection;
  onSelect: (selection: RuleSelection) => void;
  disabled: boolean;
};

export function AccessRuleTree({ journal, active, selection, onSelect, disabled }: Props) {
  const { token } = theme.useToken();
  const { companyId } = selection;
  const [lastCompany, setLastCompany] = useState(companyId);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const nodes = useMemo(() => journalTree(journal, companyId), [journal, companyId]);
  useEffect(() => {
    if (companyId) setLastCompany(companyId);
    setExpanded((old) => {
      const open = { ...old };
      open[sectionId('allFiles', companyId)] = true;
      active.path.slice(0, -1).forEach((_, index) => {
        open[branchKey(active.path.slice(0, index + 1))] = true;
      });
      return open;
    });
  }, [active, companyId]);

  function changeScope(next?: string) {
    const section = active.kind === 'section' ? active.section : undefined;
    let placeId = sectionId(section === 'company' ? 'allFiles' : section ?? 'allFiles', next);
    if (active.kind === 'folder' && !next && !journal.singleFolders.has(active.pattern.key))
      placeId = 'pattern:' + active.pattern.key;
    if (active.kind !== 'section' && next) {
      const pattern = active.pattern;
      const matching = Array.from(journal.places.values()).filter(
        (place) => place.kind === 'folder' && place.companyIds.includes(next) && place.pattern.key === pattern.key,
      );
      if (matching.length === 1) placeId = matching[0].id;
      else {
        const sections = documentPatternSections(pattern.owner, pattern.path);
        const parent = sections[sections.length - 1];
        onSelect({
          ...selection,
          companyId: next,
          placeId: sectionId(parent === 'company' ? 'allFiles' : parent ?? 'allFiles', next),
        });
        return;
      }
    }
    onSelect({ ...selection, companyId: next, placeId });
  }

  function branch(rows: JournalBranch[]): React.ReactNode {
    return rows.map(({ name, key, place, children }) => {
      const isOpen = expanded[key] ?? key === sectionId('allFiles', companyId);
      const local = place?.kind === 'pattern' ? journal.singleFolders.get(place.pattern.key) : undefined;
      const isSelected = active.id === place?.id;
      const toggle = () => setExpanded((old) => ({ ...old, [key]: !isOpen }));
      return (
        <div key={key}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              background: isSelected ? token.controlItemBgActive : undefined,
              borderRadius: token.borderRadius,
            }}
          >
            {children.length ? (
              <Button
                type="text"
                size="small"
                icon={isOpen ? <DownOutlined /> : <RightOutlined />}
                aria-label={(isOpen ? 'Свернуть ' : 'Раскрыть ') + name}
                aria-expanded={!!isOpen}
                onClick={toggle}
              />
            ) : (
              <span style={{ width: token.controlHeightSM }} />
            )}
            <Button
              type="text"
              disabled={disabled}
              aria-pressed={place ? isSelected : undefined}
              aria-label={name}
              style={{
                textAlign: 'left',
                justifyContent: 'start',
                color: isSelected ? token.colorPrimary : undefined,
                flex: 1,
                whiteSpace: 'normal',
                height: 'auto',
                padding: '6px 4px',
                minWidth: 0,
              }}
              icon={isOpen ? <FolderOpenOutlined /> : <FolderOutlined />}
              onClick={() => (place ? onSelect({ ...selection, placeId: place.id, ...local }) : toggle())}
            >
              <span style={{ overflowWrap: 'anywhere' }}>
                {name}
                {local && (
                  <Typography.Text type="secondary" style={{ display: 'block', fontSize: token.fontSizeSM }}>
                    {journal.companies.get(local.companyId)}
                  </Typography.Text>
                )}
              </span>
            </Button>
          </div>
          {isOpen && <div style={{ paddingInlineStart: 16 }}>{branch(children)}</div>}
        </div>
      );
    });
  }
  return (
    <Space direction="vertical" style={{ width: '100%' }}>
      <Typography.Text strong>Где действует правило</Typography.Text>
      <Segmented
        block
        style={{ width: '100%' }}
        aria-label="Где действует правило"
        disabled={disabled}
        value={companyId ? 'company' : 'all'}
        onChange={(value) =>
          changeScope(value === 'all' ? undefined : lastCompany ?? Array.from(journal.companies.keys())[0])
        }
        options={[
          { value: 'all', label: 'Все компании' },
          { value: 'company', label: 'Конкретная компания', disabled: journal.companies.size === 0 },
        ]}
      />
      {companyId && (
        <Select
          showSearch
          optionFilterProp="label"
          aria-label="Компания"
          disabled={disabled}
          style={{ width: '100%' }}
          value={companyId}
          onChange={changeScope}
          options={Array.from(journal.companies, ([value, label]) => ({ value, label }))}
        />
      )}
      <div
        role="group"
        aria-label="Папки"
        style={{
          border: '1px solid ' + token.colorBorderSecondary,
          borderRadius: token.borderRadius,
          maxHeight: '40vh',
          overflow: 'auto',
          padding: 4,
        }}
      >
        {branch(nodes)}
      </div>
    </Space>
  );
}
