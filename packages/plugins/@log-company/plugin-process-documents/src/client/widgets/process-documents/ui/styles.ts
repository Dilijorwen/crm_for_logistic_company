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
  .process-documents-branch {
    margin-inline-start: clamp(0px, 100cqi - 245px, 18px);
    border-inline-start: 1px solid var(--process-documents-border-secondary);
  }
  .process-documents-branch .process-documents-list {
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
  .process-documents-row {
    display: flex;
    align-items: center;
    min-height: 54px;
    gap: 12px;
    padding: 0 10px 0 13px;
    border-bottom: 1px solid var(--process-documents-border-secondary);
    transition: background-color 0.15s ease;
  }
  .process-documents-folder-head {
    min-height: 41px;
    background-color: var(--process-documents-soft);
  }
  .process-documents-name {
    display: flex;
    flex: 1;
    align-items: center;
    min-width: 0;
    gap: 9px;
    color: var(--process-documents-text);
    font-size: 14px;
    line-height: 1.4;
    font-weight: 500;
    padding: 7px 0;
    text-align: start;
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
    font-size: 19px;
    color: var(--process-documents-primary);
  }
  .process-documents-arrow.anticon {
    font-size: 11px;
    color: var(--process-documents-text-secondary);
  }
  .process-documents-icon {
    width: 27px;
    height: 32px;
    flex-shrink: 0;
  }
  .process-documents-file-info {
    display: grid;
    min-width: 0;
    gap: 2px;
  }
  .process-documents-file-title {
    display: flex;
    align-items: center;
    min-width: 0;
    gap: 7px;
  }
  .process-documents-meta,
  .process-documents-owner > span,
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
  .process-documents-owner {
    display: grid;
    max-width: 30%;
    text-align: end;
    line-height: 1.55;
  }
  .process-documents-size {
    flex: none;
  }
  .process-documents-compact-owner {
    display: none;
  }
  .process-documents-actions {
    display: flex;
    gap: 2px;
    flex: none;
    align-items: center;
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
    flex: 1;
    min-width: 0;
    justify-content: flex-start;
    padding: 0;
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
  @container (max-width: 520px) {
    .process-documents-row {
      gap: 6px;
      padding-inline: 8px;
    }
    .process-documents-name {
      font-size: 13px;
      gap: 6px;
    }
    .process-documents-owner {
      display: none;
    }
    .process-documents-compact-owner {
      display: inline;
    }
    .process-documents-size + .process-documents-compact-owner::before {
      content: ' · ';
    }
    .process-documents-branch {
      margin-inline-start: clamp(0px, 100cqi - 245px, 12px);
    }
    .process-documents-list-search .process-documents-row {
      flex-wrap: wrap;
    }
    .process-documents-file-location.ant-btn {
      order: 1;
      flex: 0 0 100%;
      padding-block-end: 6px;
    }
  }
  @container (max-width: 375px) {
    .process-documents-file-title {
      display: grid;
      gap: 2px;
      justify-items: start;
    }
    .process-documents-name-text {
      max-width: 100%;
    }
    .process-documents-folder-head.is-removing .process-documents-name {
      flex-wrap: wrap;
    }
    .process-documents-folder-head.is-removing .process-documents-name-text {
      max-width: calc(100% - 48px);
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
