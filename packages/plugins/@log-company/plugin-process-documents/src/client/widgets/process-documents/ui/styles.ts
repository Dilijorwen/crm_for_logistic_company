/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { theme } from 'antd';
import { css } from '@nocobase/client';
import type { CSSProperties } from 'react';

export const blockClass = css`
  &.process-documents-scroll {
    height: min(440px, 70dvh);
    overflow: hidden;
  }

  &.process-documents-scroll > .process-documents-shell {
    display: flex;
    flex-direction: column;
    height: 100%;
  }

  &.process-documents-scroll > .process-documents-shell > :not(.process-documents-list) {
    flex-shrink: 0;
  }

  &.process-documents-scroll > .process-documents-shell > .process-documents-list {
    flex: 1;
  }

  .process-documents-shell {
    display: grid;
    gap: 12px;
  }

  .process-documents-heading {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .process-documents-heading > .anticon {
    font-size: 18px;
    color: var(--process-documents-primary);
  }

  .process-documents-toolbar {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    align-items: center;
    justify-content: flex-end;
  }

  .process-documents-upload-destination {
    display: flex;
    align-items: baseline;
    gap: 8px;
    margin-bottom: 14px;
    color: var(--process-documents-text-secondary);
    overflow-wrap: anywhere;
  }

  .process-documents-upload-zone {
    display: grid;
    justify-items: center;
    gap: 6px;
    padding: 24px 12px;
    text-align: center;
    border: 1px dashed color-mix(in srgb, var(--process-documents-primary) 55%, var(--process-documents-border));
    border-radius: 8px;
    background: color-mix(in srgb, var(--process-documents-primary) 5%, var(--process-documents-bg));
  }

  .process-documents-upload-zone.is-dragging {
    border-color: var(--process-documents-primary);
    background: color-mix(in srgb, var(--process-documents-primary) 14%, var(--process-documents-bg));
  }

  .process-documents-upload-icon {
    color: var(--process-documents-primary);
    font-size: 24px;
    margin-bottom: 4px;
  }

  .process-documents-upload-choices {
    display: flex;
    justify-content: center;
    align-items: center;
    flex-wrap: wrap;
    margin-top: 8px;
  }

  .process-documents-list {
    display: flex;
    flex-direction: column;
    min-height: 0;
    container-type: inline-size;
    border: 1px solid var(--process-documents-border-secondary);
    border-radius: 8px;
    background: var(--process-documents-bg);
    overflow: hidden;
  }
  .process-documents-list-rows {
    flex: 1;
    min-height: 0;
    overflow: auto;
    scrollbar-width: thin;
    overscroll-behavior-x: contain;
  }
  .process-documents-list-dragging,
  .process-documents-row.process-documents-row-drop-target {
    box-shadow: inset 0 0 0 2px var(--process-documents-primary);
    background-color: var(--process-documents-row-hover);
  }

  .process-documents-form-controls {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
    padding: 10px 12px;
    border-bottom: 1px solid var(--process-documents-border-secondary);
  }
  .process-documents-form-controls .process-documents-toolbar {
    margin-inline-start: auto;
  }
  .process-documents-form-controls > .ant-alert {
    flex-basis: 100%;
  }
  .process-documents-form-hint {
    padding: 9px 12px;
    color: var(--process-documents-text-secondary);
    font-size: 13px;
    border-top: 1px solid var(--process-documents-border-secondary);
  }
  .process-documents-branch .process-documents-list {
    container-type: normal;
    height: auto;
    overflow: visible;
    border: 0;
    border-radius: 0;
  }
  .process-documents-branch .process-documents-list-rows {
    flex: none;
    overflow: visible;
  }
  .process-documents-branch .ant-empty {
    margin: 0;
    padding: 12px 30px;
    text-align: start;
    color: var(--process-documents-text-secondary);
    border-bottom: 1px solid var(--process-documents-border-secondary);
  }
  .process-documents-branch .ant-empty-image {
    display: none;
  }
  .process-documents-columns,
  .process-documents-row {
    display: grid;
    grid-template-columns:
      minmax(0, 1fr) clamp(138px, 18cqi, 190px) clamp(74px, 10cqi, 112px) clamp(124px, 19cqi, 240px)
      28px;
    align-items: center;
    column-gap: 12px;
    padding: 0 10px 0 13px;
    min-height: 39px;
  }
  .process-documents-columns {
    position: sticky;
    inset-block-start: 0;
    z-index: 1;
    min-height: 34px;
    color: var(--process-documents-text-secondary);
    background-color: var(--process-documents-bg);
    border-bottom: 1px solid var(--process-documents-border-secondary);
  }
  .process-documents-columns button {
    display: flex;
    align-items: center;
    gap: 5px;
    min-width: 0;
    min-height: 32px;
    padding: 0;
    border: 0;
    font: inherit;
    font-size: 13px;
    font-weight: 500;
    background: transparent;
    color: inherit;
    cursor: pointer;
    white-space: nowrap;
  }
  .process-documents-columns button:hover,
  .process-documents-columns button:focus-visible,
  .process-documents-columns .ant-dropdown-open {
    color: var(--process-documents-primary);
  }
  .process-documents-columns .anticon {
    font-size: 10px;
  }
  .process-documents-short-label {
    display: none;
  }
  .process-documents-column-person,
  .process-documents-owner {
    margin-inline-start: 6px;
  }
  .process-documents-column-size {
    justify-content: flex-end;
  }
  .process-documents-row {
    transition: background-color 0.15s ease;
    --document-indent: min(calc(var(--documents-depth, 0) * 16px), max(0px, 45cqi - 185px), 180px);
  }
  :where(
      .process-documents-file:nth-child(even),
      .process-documents-folder:nth-child(even) > .process-documents-folder-head
    ) {
    background-color: var(--process-documents-soft);
  }
  .process-documents-name {
    display: flex;
    grid-column: 1;
    grid-row: 1;
    align-items: center;
    min-width: 0;
    gap: 7px;
    color: var(--process-documents-text);
    font-size: 14px;
    line-height: 1.4;
    font-weight: 500;
    padding: 7px 0;
    padding-inline-start: var(--document-indent);
    text-align: start;
  }
  .process-documents-file .process-documents-name {
    padding-inline-start: calc(var(--document-indent) + 18px);
  }
  button.process-documents-name {
    align-self: stretch;
    border: 0;
    font-family: inherit;
    background: transparent;
    cursor: pointer;
  }
  .process-documents-name:disabled {
    cursor: default;
  }
  .process-documents-name[aria-expanded='true'] {
    font-weight: 600;
  }
  .process-documents-row:hover {
    background-color: var(--process-documents-row-hover);
  }
  button.process-documents-name:enabled:hover {
    color: var(--process-documents-primary);
  }
  .process-documents-folder-icon.anticon {
    font-size: 18px;
    color: var(--process-documents-primary);
  }
  .process-documents-arrow.anticon {
    font-size: 11px;
    color: var(--process-documents-text-secondary);
  }
  .process-documents-icon {
    width: 18px;
    height: 18px;
    flex-shrink: 0;
  }
  .process-documents-meta,
  .process-documents-name-text {
    min-width: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .process-documents-meta {
    color: var(--process-documents-text-secondary);
    font-size: 12px;
    font-weight: 400;
    font-variant-numeric: tabular-nums;
  }
  .process-documents-size {
    text-align: end;
  }
  .process-documents-restore,
  .process-documents-actions {
    grid-column: -2;
    grid-row: 1;
    justify-self: end;
  }
  .is-removing > .process-documents-owner {
    padding-inline-end: 60px;
  }
  .process-documents-actions .ant-btn {
    width: 28px;
    height: 28px;
    color: var(--process-documents-text-secondary);
  }
  .process-documents-actions .anticon-ellipsis {
    font-size: 18px;
  }
  .process-documents-file-location.ant-btn {
    grid-column: 1 / -1;
    grid-row: 2;
    min-width: 0;
    justify-content: flex-start;
    padding: 0 0 6px;
    height: auto;
    white-space: normal;
    text-align: start;
    overflow-wrap: anywhere;
    font-size: 13px;
  }
  .process-documents-file.is-draft {
    background-color: var(--process-documents-pending-bg);
  }
  .process-documents-row.is-removing {
    background-color: var(--process-documents-error-bg);
  }
  .is-removing .process-documents-name-text {
    color: var(--process-documents-text-secondary);
    text-decoration: line-through;
  }
  .process-documents-badge {
    border-radius: 5px;
    display: inline-flex;
    align-items: center;
    flex-shrink: 0;
    gap: 4px;
    white-space: nowrap;
    padding: 2px 6px;
    font-size: 12px;
    font-weight: 500;
    background-color: color-mix(in srgb, currentColor 9%, transparent);
  }
  .process-documents-badge.is-removing {
    color: var(--process-documents-error);
  }
  .process-documents-badge.is-draft {
    color: var(--process-documents-pending);
  }
  @container (max-width: 820px) {
    .process-documents-name-text {
      display: -webkit-box;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
      white-space: normal;
      overflow-wrap: anywhere;
    }
  }
  @container (max-width: 660px) {
    .process-documents-columns,
    .process-documents-row {
      grid-template-columns: minmax(0, 1fr) 110px 64px minmax(108px, 20cqi) 28px;
      column-gap: 7px;
      padding-inline: 8px;
    }
    .process-documents-name {
      font-size: 13px;
    }
    .process-documents-columns button {
      font-size: 12px;
      gap: 3px;
    }
    .process-documents-column-date > span:first-child {
      display: none;
    }
    .process-documents-column-date .process-documents-short-label {
      display: inline;
    }
    .process-documents-name:has(.process-documents-badge) {
      flex-wrap: wrap;
      row-gap: 2px;
    }
    .process-documents-name:has(.process-documents-badge) .process-documents-name-text {
      max-width: calc(100% - 44px);
    }
  }
  @container (max-width: 519px) {
    .process-documents-columns {
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      column-gap: 6px;
    }
    .process-documents-column-person {
      margin-inline-start: 0;
    }
    .process-documents-row {
      grid-template-columns: 110px 64px minmax(0, 1fr) 28px;
      padding-bottom: 6px;
      --document-indent: min(calc(var(--documents-depth, 0) * 12px), 22cqi);
    }
    .process-documents-name {
      grid-column: 1 / -2;
      padding-block: 6px 2px;
    }
    .process-documents-row.is-removing .process-documents-name {
      margin-inline-end: 60px;
    }
    .process-documents-meta {
      grid-row: 2;
    }
    .process-documents-row > .process-documents-owner {
      grid-column: 3 / -1;
      padding-inline-end: 0;
    }
    .process-documents-file-location.ant-btn {
      grid-row: 3;
      padding: 3px 0 0;
    }
  }
  @container (max-width: 310px) {
    .process-documents-column-person > span:first-child {
      display: none;
    }
    .process-documents-column-person .process-documents-short-label {
      display: inline;
    }
    .process-documents-columns button,
    .process-documents-meta {
      font-size: 11px;
    }
    .process-documents-row {
      grid-template-columns: 102px 52px minmax(0, 1fr) 28px;
    }
  }
`;

export function useDocumentsTheme(): CSSProperties {
  const { token } = theme.useToken();
  return {
    '--process-documents-border': token.colorBorder,
    '--process-documents-border-secondary': token.colorBorderSecondary,
    '--process-documents-soft': token.colorFillQuaternary,
    '--process-documents-pending-bg': token.colorWarningBg,
    '--process-documents-error-bg': token.colorErrorBg,
    '--process-documents-pending': token.colorWarningText,
    '--process-documents-error': token.colorErrorText,
    '--process-documents-bg': token.colorBgContainer,
    '--process-documents-primary': token.colorPrimary,
    '--process-documents-row-hover': token.colorBgTextHover,
    '--process-documents-text': token.colorText,
    '--process-documents-text-secondary': token.colorTextSecondary,
  } as CSSProperties;
}
