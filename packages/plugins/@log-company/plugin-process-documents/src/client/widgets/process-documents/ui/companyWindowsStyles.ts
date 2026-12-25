/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { css } from '@nocobase/client';

export const companyWindowsClass = css`
  container-type: inline-size;
  color: var(--process-documents-text);

  [hidden] {
    display: none !important;
  }
  .companies-header,
  .company-title,
  .companies-filters,
  .company-tools,
  .company-upload-tools {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
    min-width: 0;
  }
  .companies-header {
    margin-bottom: 12px;
  }
  .documents-topbar {
    padding-bottom: 10px;
    border-bottom: 1px solid var(--process-documents-border-secondary);
    column-gap: 12px;
  }
  .documents-title {
    font-size: 16px;
    font-weight: 600;
    margin-inline-end: 10px;
  }
  .documents-topbar .companies-filters {
    gap: 14px;
  }
  .documents-topbar .companies-filters .ant-btn {
    border: 0;
    border-radius: 0;
    padding-inline: 3px;
    color: var(--process-documents-text-secondary);
    font-weight: 500;
  }
  .documents-topbar .companies-filters .ant-btn:is(:hover, :focus-visible, :active) {
    background: transparent;
    color: var(--process-documents-primary);
  }
  .documents-topbar .companies-filters .ant-btn[aria-pressed='true'] {
    color: var(--process-documents-primary);
    position: relative;
  }
  .documents-topbar .companies-filters .ant-btn[aria-pressed='true']:after {
    content: '';
    position: absolute;
    inset: auto 0 -11px;
    height: 2px;
    background: currentColor;
  }
  .companies-group.ant-btn,
  .company-fold.ant-btn {
    font-weight: 600;
    padding: 0 6px;
  }
  .company-fold.ant-btn {
    display: flex;
    align-items: center;
    justify-content: flex-start;
    flex: 1;
    min-width: 95px;
    overflow: hidden;
  }
  .company-fold span:last-child,
  .company-hit-name span:last-child {
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .company-fold .anticon,
  .companies-group .anticon {
    font-size: 12px;
  }
  .companies-group.ant-btn {
    margin: 2px 0 8px;
  }
  .companies-group.ant-btn .ant-typography {
    font-size: 12px;
    font-weight: 500;
    padding: 1px 6px;
    border-radius: 5px;
    background: var(--process-documents-soft);
  }
  .companies-grid {
    display: grid;
    align-items: start;
    gap: 16px;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    margin-bottom: 12px;
  }
  @container (max-width: 1480px) {
    .companies-grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }
  @container (max-width: 940px) {
    .companies-grid {
      grid-template-columns: minmax(0, 1fr);
    }
  }
  .companies-grid.is-search-location {
    grid-template-columns: minmax(0, 1fr);
  }
  .company-window {
    min-width: 0;
    container-type: inline-size;
    background: var(--process-documents-bg);
    border: 1px solid var(--process-documents-border-secondary);
    border-radius: 8px;
    overflow: hidden;
  }
  .company-title {
    padding: 10px 12px;
    gap: 6px;
  }
  .company-title .company-tools {
    gap: 2px;
    margin-inline-start: auto;
  }
  .company-upload-tools:empty {
    display: none;
  }
  .company-upload-tools .ant-btn {
    font-size: 13px;
    padding-inline: 9px;
    height: 30px;
  }
  .company-body,
  .company-window .company-hit-list {
    border-top: 1px solid var(--process-documents-border-secondary);
    height: clamp(280px, 42dvh, 410px);
  }
  .company-ved .company-body,
  .companies-grid.is-search-location .company-body {
    height: clamp(330px, 67dvh, 880px);
  }
  .company-browser,
  .company-browser .company-files-area {
    height: 100%;
    min-width: 0;
    min-height: 0;
  }
  .company-files-area {
    overflow: auto;
    scrollbar-width: thin;
    overscroll-behavior-x: contain;
  }
  .company-files-area .process-documents-scroll,
  .company-files-area .process-documents-shell,
  .company-files-area .process-documents-list,
  .company-files-area .process-documents-list-rows {
    overflow: visible;
    flex: none;
    height: auto;
    border: none;
    border-radius: 0;
  }
  .company-files-area .process-documents-shell {
    gap: 0;
  }
  .company-files-area .process-documents-shell > .process-documents-list {
    flex: none;
  }
  .company-files-area .process-documents-branch .ant-alert {
    margin: 4px 8px;
  }
  .company-tools .ant-btn {
    color: var(--process-documents-text-secondary);
  }
  .company-hit-name .process-documents-icon {
    width: 18px;
    height: 18px;
  }
  @container (max-width: 640px) {
    .company-title {
      padding: 8px;
    }
    .company-add-folder.ant-btn > span:last-child:not(.ant-btn-icon) {
      display: none;
    }
    .company-upload-tools .company-add-folder.ant-btn {
      padding-inline: 7px;
    }
  }
  @container (max-width: 423px) {
    .company-upload-tools {
      width: 100%;
      justify-content: end;
    }
  }
  .company-hit-list {
    overflow: auto;
    border: 1px solid var(--process-documents-border);
    border-radius: 6px;
  }
  .company-window .company-hit-list {
    border-inline: 0;
    border-bottom: 0;
    border-radius: 0;
  }
  .company-hit {
    display: grid;
    grid-template-columns: minmax(0, 2fr) minmax(0, 3fr) 90px 28px;
    align-items: center;
    gap: 12px;
    padding: 8px 14px;
    border-bottom: 1px solid var(--process-documents-border-secondary);
  }
  .company-hit:last-child {
    border-bottom: none;
  }
  .company-hit:hover {
    background: var(--process-documents-row-hover);
  }
  .company-hit-heading {
    color: var(--process-documents-text-secondary);
    font-size: 13px;
  }
  .company-hit-path {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 2px 6px;
    min-width: 0;
    font-size: 13px;
  }
  .company-hit-segment {
    display: inline-flex;
    align-items: baseline;
    gap: 6px;
    min-width: 0;
  }
  .company-hit-separator {
    color: var(--process-documents-text-secondary);
  }
  .company-hit-segment button {
    border: 0;
    padding: 2px 0;
    border-radius: 2px;
    font: inherit;
    text-align: start;
    color: var(--process-documents-primary);
    background: transparent;
    cursor: pointer;
    overflow-wrap: anywhere;
    min-width: 0;
  }
  .company-hit-segment button:hover,
  .company-hit-segment button:focus-visible {
    text-decoration: underline;
  }
  .company-hit-name.ant-btn {
    display: flex;
    align-items: center;
    text-align: start;
    justify-content: start;
    padding: 0;
    height: auto;
    max-width: 100%;
  }
  .company-hit-name .anticon {
    font-size: 18px;
  }
  .company-window .company-hit {
    grid-template-columns: minmax(0, 1fr) auto 28px;
    row-gap: 3px;
  }
  .company-window .company-hit-path {
    grid-column: 1 / -1;
    grid-row: 2;
  }
  @container (max-width: 680px) {
    .company-hit {
      grid-template-columns: minmax(0, 1fr) auto 28px;
      gap: 4px 6px;
    }
    .company-hit-path {
      grid-column: 1 / -1;
      grid-row: 2;
    }
    .company-hit-heading {
      display: none;
    }
  }
`;
