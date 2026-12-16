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
    margin: 4px 0 8px;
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
  .companies-grid.is-wide {
    grid-template-columns: minmax(0, 1fr);
  }
  .company-window {
    min-width: 0;
    container-type: inline-size;
    background: var(--process-documents-bg);
    border: 1px solid var(--process-documents-border);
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
  .is-wide .company-body {
    height: clamp(360px, 68dvh, 900px);
  }
  .company-browser {
    height: 100%;
    min-width: 0;
  }
  .company-browser nav {
    padding: 8px 12px 0;
    max-height: 84px;
    overflow: auto;
  }
  .company-browser nav .ant-space-item {
    min-width: 0;
    max-width: 100%;
    overflow-wrap: anywhere;
  }
  .company-browser nav .ant-btn {
    max-width: 100%;
    height: auto;
    white-space: normal;
    overflow-wrap: anywhere;
  }
  .company-browser .company-files-area {
    flex: 1;
    overflow: auto;
    padding: 0 12px 12px;
    min-height: 0;
  }
  .company-files-area > .process-documents-scroll,
  .company-files-area > div:has(> .process-documents-list),
  .company-files-area > .company-catalog-list:has(> .ant-space-item:only-child),
  .company-catalog-list > .ant-space-item:only-child,
  .company-catalog-list > .ant-space-item:only-child > div,
  .company-files-area > div > .process-documents-list,
  .company-catalog-list > .ant-space-item:only-child .process-documents-list {
    height: 100%;
  }
  .company-files-area .process-documents-shell {
    overflow: auto;
    gap: 6px;
  }
  .company-files-area .process-documents-shell > .process-documents-list {
    min-height: 110px;
  }
  .company-files-area .process-documents-shell .company-catalog-list {
    max-height: 45%;
    overflow: auto;
  }
  .company-files-area .process-documents-row {
    min-height: 40px;
  }
  @container (max-width: 660px) {
    .company-files-area .process-documents-columns {
      display: none;
    }
    .company-title {
      padding: 8px;
    }
  }
  @container (max-width: 440px) {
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
    grid-template-columns: minmax(0, 1fr) minmax(185px, 30%) 90px 28px;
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
  .company-hit-owner {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    overflow-wrap: anywhere;
  }
  .company-hit-name.ant-btn,
  .company-hit-path.ant-btn {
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
  .company-hit-path.ant-btn {
    white-space: normal;
    overflow-wrap: anywhere;
    font-size: 12px;
  }
  .company-window .company-hit {
    grid-template-columns: minmax(0, 1fr) auto 28px;
  }
  @container (max-width: 680px) {
    .company-hit {
      grid-template-columns: minmax(0, 1fr) auto 28px;
      gap: 6px;
    }
    .company-hit-owner {
      grid-column: 1 / -1;
      grid-row: 2;
      font-size: 12px;
    }
    .company-hit-heading {
      display: none;
    }
  }
`;
