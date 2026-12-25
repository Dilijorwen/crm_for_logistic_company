/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React, { useEffect, useMemo, useState } from 'react';
import { Button, Popover, theme, Typography } from 'antd';
import { BankOutlined, DownOutlined, ExclamationCircleFilled, FolderOutlined, RightOutlined } from '@ant-design/icons';
import {
  journalTree,
  type Journal,
  type JournalArea,
  type JournalBranch,
  type JournalPlace,
} from '../model/permissionJournal';
import type { RuleSelection } from '../model/usePermissionJournal';

type Props = {
  journal: Journal;
  area: JournalArea;
  active: JournalPlace;
  configured: ReadonlySet<string>;
  selection: RuleSelection;
  onSelect: (selection: RuleSelection) => void;
  disabled: boolean;
};

function activeAncestors(nodes: JournalBranch[], placeId: string): string[] | undefined {
  for (const { key, place, children } of nodes) {
    if (place?.id === placeId) return [];
    const nested = activeAncestors(children, placeId);
    if (nested) return [key, ...nested];
  }
}

function MissingCompanies({ name, companies }: { name: string; companies: string[] }) {
  const { token } = theme.useToken();
  return (
    <div style={{ maxWidth: 'min(265px, 72vw)', overflowWrap: 'anywhere' }}>
      <Typography.Text strong>Папка «{name}» есть не во всех компаниях</Typography.Text>
      <div style={{ marginTop: 6, color: token.colorTextSecondary }}>Где её нет</div>
      <ul style={{ margin: '4px 0 0', padding: 0, listStyle: 'none', maxHeight: '30vh', overflow: 'auto' }}>
        {companies.map((company, index) => (
          <li key={index} style={{ display: 'flex', gap: 8, paddingBlock: 2 }}>
            <BankOutlined aria-hidden style={{ color: token.colorTextSecondary }} />
            {company}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function AccessRuleTree({ journal, area, active, configured, selection, onSelect, disabled }: Props) {
  const { token } = theme.useToken();
  const { companyId, processId } = selection;
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [notice, setNotice] = useState<{ key: string; pinned: boolean }>();
  const nodes = useMemo(() => journalTree(journal, companyId, area, processId), [journal, companyId, area, processId]);
  const ancestors = useMemo(() => activeAncestors(nodes, active.id) ?? [], [nodes, active.id]);
  useEffect(() => {
    setNotice(undefined);
    setExpanded((old) => (ancestors.every((key) => old.has(key)) ? old : new Set([...old, ...ancestors])));
  }, [ancestors]);

  // Escape closes the folder hint before the surrounding permissions dialog.
  const showingNotice = !!notice;
  useEffect(() => {
    if (!showingNotice) return;
    function dismiss(event: KeyboardEvent) {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      setNotice(undefined);
    }
    document.addEventListener('keydown', dismiss, true);
    return () => document.removeEventListener('keydown', dismiss, true);
  }, [showingNotice]);

  function warning({ name, key, missingCompanies }: JournalBranch) {
    if (area !== 'companies' || companyId || !missingCompanies?.length) return null;
    const visible = notice?.key === key;
    return (
      <Popover
        placement="right"
        trigger={['hover', 'focus']}
        open={visible}
        onOpenChange={(open) =>
          setNotice((old) => {
            if (old?.pinned) return old;
            if (open) return { key, pinned: false };
            return old?.key === key ? undefined : old;
          })
        }
        content={<MissingCompanies name={name} companies={missingCompanies} />}
      >
        <Button
          type="text"
          aria-label={'Где нет папки «' + name + '»'}
          aria-expanded={visible}
          style={{ flex: 'none', background: visible ? token.colorWarningBg : undefined }}
          icon={<ExclamationCircleFilled aria-hidden style={{ color: token.colorWarning }} />}
          onBlur={() => setNotice((old) => (old?.key === key ? undefined : old))}
          onClick={(event) => {
            event.currentTarget.focus();
            setNotice((old) => (old?.key === key && old.pinned ? undefined : { key, pinned: true }));
          }}
        />
      </Popover>
    );
  }

  function branch(rows: JournalBranch[], depth = 0): React.ReactNode {
    return rows.map((row) => {
      const { name, key, place, children } = row;
      const isRoot = key === nodes[0]?.key;
      const isOpen = isRoot || expanded.has(key);
      const hasRule = !!place && configured.has(place.id);
      const local =
        area === 'companies' && place?.kind === 'pattern' && !place.rules.length && !hasRule
          ? journal.singleFolders.get(place.pattern.key)
          : undefined;
      const isSelected = active.id === place?.id;
      function choose() {
        if (place) onSelect({ ...selection, placeId: place.id, ...local });
        else toggle();
      }
      function toggle() {
        setNotice(undefined);
        if (isOpen && place && ancestors.includes(key)) choose();
        setExpanded((old) => {
          const next = new Set(old);
          if (isOpen) next.delete(key);
          else next.add(key);
          return next;
        });
      }
      return (
        <React.Fragment key={key}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              paddingInlineStart: 'min(' + Math.max(0, depth - 1) * 16 + 'px, 30%)',
              marginBlock: 2,
            }}
          >
            {!isRoot &&
              (children.length ? (
                <Button
                  type="text"
                  size="small"
                  disabled={disabled}
                  icon={isOpen ? <DownOutlined /> : <RightOutlined />}
                  aria-label={(isOpen ? 'Свернуть ' : 'Раскрыть ') + name}
                  aria-expanded={isOpen}
                  onClick={toggle}
                />
              ) : (
                <span style={{ flex: '0 0 ' + token.controlHeightSM + 'px' }} />
              ))}
            <Button
              type="text"
              disabled={disabled}
              aria-pressed={place ? isSelected : undefined}
              aria-expanded={place ? undefined : isOpen}
              aria-label={name}
              style={{
                textAlign: 'left',
                justifyContent: 'start',
                color: isSelected ? token.colorPrimaryText : undefined,
                background: isSelected ? token.controlItemBgActive : undefined,
                fontWeight: isSelected ? 600 : undefined,
                flex: 1,
                whiteSpace: 'normal',
                height: 'auto',
                minHeight: 36,
                padding: '7px 6px',
                minWidth: 0,
              }}
              icon={<FolderOutlined aria-hidden style={{ color: isSelected ? undefined : token.colorTextSecondary }} />}
              onClick={choose}
            >
              <span style={{ overflowWrap: 'anywhere' }}>{name}</span>
              {hasRule && (
                <i
                  role="img"
                  aria-label="Есть отдельное правило"
                  title="Для выбранного получателя задано отдельное правило"
                  style={{
                    flex: '0 0 6px',
                    height: 6,
                    borderRadius: '50%',
                    marginInlineStart: 'auto',
                    background: token.colorPrimary,
                  }}
                />
              )}
            </Button>
            {warning(row)}
          </div>
          {isOpen && !!children.length && branch(children, depth + 1)}
        </React.Fragment>
      );
    });
  }
  return (
    <div
      role="group"
      aria-label="Папки"
      style={{
        border: '1px solid ' + token.colorBorder,
        borderRadius: token.borderRadiusLG,
        background: token.colorBgContainer,
        overflow: 'hidden',
      }}
    >
      <div
        style={{
          background: token.colorFillSecondary,
          padding: '10px 13px',
          fontWeight: 600,
          fontSize: token.fontSizeSM,
        }}
      >
        Папки
      </div>
      <div style={{ maxHeight: 'min(52vh, 550px)', overflow: 'auto', padding: 5 }}>{branch(nodes)}</div>
    </div>
  );
}
