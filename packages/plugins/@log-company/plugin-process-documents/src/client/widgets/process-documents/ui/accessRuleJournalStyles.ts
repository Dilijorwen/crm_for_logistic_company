/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { css } from '@nocobase/client';

export const accessRuleJournalClass = css`
  container-type: inline-size;
  min-width: 0;
  .journal-tools {
    display: grid;
    grid-template-columns: minmax(0, 0.82fr) minmax(0, 1fr) max-content;
    align-items: center;
    gap: 10px;
    margin-bottom: 14px;
  }
  .journal-tools > * {
    min-width: 0;
  }
  .journal-frame {
    max-height: 52vh;
    overflow: auto;
    border-radius: 8px;
    border: 1px solid var(--journal-border);
    background-color: var(--journal-surface);
  }
  table {
    table-layout: fixed;
    width: 100%;
    border-spacing: 0;
    border-collapse: separate;
    text-align: start;
    font-size: 13px;
  }
  th,
  td {
    overflow-wrap: anywhere;
    vertical-align: middle;
    padding: 12px 8px;
    text-align: start;
    border-bottom: 1px solid var(--journal-line);
  }
  th {
    position: sticky;
    top: 0;
    z-index: 1;
    background: linear-gradient(var(--journal-head), var(--journal-head)), var(--journal-surface);
    border-color: var(--journal-border);
    padding-block: 10px;
    font-size: 12px;
    font-weight: 600;
  }
  th:first-child {
    width: 36%;
  }
  th:last-child {
    width: 154px;
  }
  th:first-child,
  td:first-child {
    padding-inline-start: 16px;
  }
  th:last-child,
  td:last-child {
    padding-inline-end: 16px;
  }
  tbody tr:last-child td {
    border-bottom: 0;
  }
  tbody tr:is(:hover, :focus-within, .journal-open) {
    background: var(--journal-hover);
  }
  .journal-person,
  .journal-summary,
  .journal-details > div {
    display: flex;
    align-items: center;
    gap: 4px 10px;
  }
  .journal-person {
    font-weight: 500;
  }
  .journal-person small {
    display: block;
    font-weight: 400;
    color: var(--journal-quiet);
    font-size: 12px;
  }
  .journal-person .ant-badge {
    margin-inline-start: 6px;
  }
  .journal-icon {
    width: 29px;
    height: 29px;
    flex-shrink: 0;
    display: grid;
    place-items: center;
    border-radius: 8px;
    font-size: 16px;
  }
  .journal-summary,
  .journal-details > div {
    flex-wrap: wrap;
    color: var(--journal-quiet);
  }
  .journal-summary .ant-btn,
  .journal-details .ant-btn {
    display: inline-flex;
    align-items: center;
    padding: 2px 0;
    font-size: 12px;
    white-space: normal;
    text-align: start;
    height: auto;
    min-width: 0;
  }
  .journal-summary .anticon {
    font-size: 10px;
  }
  .journal-actions {
    text-align: end;
    white-space: nowrap;
  }
  .journal-details {
    padding-block: 0;
    font-size: 12px;
  }
  .journal-details > div {
    justify-content: space-between;
    padding-block: 8px;
  }
  .journal-details > div + div {
    border-top: 1px dashed var(--journal-line);
  }
  .ant-pagination {
    margin-top: 12px;
  }
  @container (max-width: 625px) {
    .journal-tools {
      grid-template-columns: minmax(0, 1fr) max-content;
      gap: 8px;
    }
    .journal-tools > .ant-input-affix-wrapper {
      grid-area: 2 / 1 / 3 / -1;
    }
    th:last-child {
      width: 60px;
    }
    .journal-actions .ant-btn {
      padding-inline: 8px;
    }
    .journal-actions .journal-edit-text {
      display: none;
    }
    .journal-person {
      column-gap: 7px;
    }
    .journal-icon {
      width: 24px;
      height: 24px;
    }
  }
  @container (max-width: 450px) {
    table,
    tbody {
      display: block;
    }
    thead {
      display: none;
    }
    tbody tr {
      display: grid;
      grid-template-columns: minmax(0, 1fr) 40px;
      gap: 5px;
      align-items: center;
      padding: 12px;
      border-bottom: 1px solid var(--journal-line);
    }
    tbody tr:last-child {
      border-bottom: 0;
    }
    tbody tr > td:only-child,
    tbody tr > td {
      padding: 0;
      border: 0;
    }
    .journal-summary {
      padding-inline-start: 31px;
      font-size: 12px;
    }
    .journal-actions {
      grid-area: 1 / 2 / 3 / 3;
    }
    .journal-details {
      grid-column: 1 / -1;
    }
    .journal-tools > .ant-btn {
      padding-inline: 8px;
    }
  }
  @container (max-width: 330px) {
    .journal-tools {
      grid-template-columns: minmax(0, 1fr);
    }
  }
`;
