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

  .process-documents-shell > .process-documents-heading {
    padding-bottom: 12px;
    border-bottom: 1px solid var(--process-documents-border-secondary);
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

  .process-documents-breadcrumbs {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    align-items: center;
    color: var(--process-documents-text-secondary);
    font-size: 13px;
  }

  .process-documents-crumb {
    color: var(--process-documents-primary);
    border: 0;
    padding: 0;
    height: auto;
  }

  .process-documents-list {
    display: flex;
    flex-direction: column;
    min-height: 0;
    container-type: inline-size;
    border: 1px solid var(--process-documents-border);
    border-radius: 6px;
    background: var(--process-documents-bg);
    overflow: hidden;
  }

  .process-documents-list-rows {
    flex: 1;
    min-height: 0;
    overflow: auto;
  }

  .process-documents-list-dragging {
    border-color: var(--process-documents-primary);
    box-shadow: inset 0 0 0 1px var(--process-documents-primary);
  }

  .process-documents-form-controls {
    flex-shrink: 0;
    display: grid;
    gap: 8px;
    padding: 10px;
    border-bottom: 1px solid var(--process-documents-border-secondary);
  }

  .process-documents-form-hint {
    padding: 8px 10px 0;
    color: var(--process-documents-text-secondary);
    font-size: 13px;
  }

  .process-documents-draft-folder {
    padding: 8px 10px;
    overflow-wrap: anywhere;
  }

  .process-documents-row {
    display: grid;
    grid-template-columns: minmax(150px, 1fr) 60px 75px 125px minmax(90px, 120px) 68px;
    gap: 12px;
    align-items: center;
    min-height: 44px;
    padding: 7px 10px;
    border-bottom: 1px solid var(--process-documents-border-secondary);
    background: var(--process-documents-bg);
    transition: background-color 0.15s ease;
  }

  .process-documents-list-search .process-documents-row {
    grid-template-columns: minmax(100px, 1fr) minmax(140px, 1.6fr) 44px 65px 116px 94px 30px;
  }

  .process-documents-file-location.ant-btn {
    justify-content: flex-start;
    padding: 0;
    height: auto;
    white-space: normal;
    text-align: start;
    overflow-wrap: anywhere;
  }

  .process-documents-row:hover {
    background: var(--process-documents-row-hover);
  }

  .process-documents-row.process-documents-row-drop-target {
    background: var(--process-documents-row-hover);
    box-shadow: inset 0 0 0 1px var(--process-documents-primary);
  }

  .process-documents-columns {
    font-weight: 500;
    color: var(--process-documents-text-secondary);
  }

  .process-documents-row:last-child {
    border-bottom: 0;
  }

  .process-documents-name {
    display: inline-flex;
    align-items: center;
    min-width: 0;
    gap: 8px;
    color: var(--process-documents-text);
  }

  .process-documents-name .anticon {
    font-size: 21px;
  }

  button.process-documents-name {
    width: 100%;
    border: 0;
    background: transparent;
    padding: 0;
    font: inherit;
    text-align: left;
    cursor: pointer;
  }

  button.process-documents-name:hover {
    color: var(--process-documents-primary);
  }

  .process-documents-name-text {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .process-documents-meta {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--process-documents-text-secondary);
    font-size: 12px;
  }

  .process-documents-actions {
    display: flex;
    justify-content: flex-end;
    gap: 4px;
  }

  @container (max-width: 760px) {
    .process-documents-list-search .process-documents-row {
      grid-template-columns: minmax(0, 1fr) minmax(0, 1.4fr) 75px auto;
      gap: 8px;
    }

    .process-documents-list-search .process-documents-meta:not(.process-documents-size) {
      display: none;
    }
  }

  @container (max-width: 640px) {
    .process-documents-row {
      grid-template-columns: minmax(0, 1fr) 75px auto;
      gap: 6px;
    }

    .process-documents-meta:not(.process-documents-size) {
      display: none;
    }
  }
`;

export function useDocumentsTheme(): CSSProperties {
  const { token } = theme.useToken();
  return {
    '--process-documents-border': token.colorBorder,
    '--process-documents-border-secondary': token.colorBorderSecondary,
    '--process-documents-bg': token.colorBgContainer,
    '--process-documents-primary': token.colorPrimary,
    '--process-documents-row-hover': token.colorBgTextHover,
    '--process-documents-text': token.colorText,
    '--process-documents-text-secondary': token.colorTextSecondary,
  } as CSSProperties;
}
