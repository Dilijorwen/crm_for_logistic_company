/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { css } from '@nocobase/client';

export const accessDialogClass = css`
  container-type: inline-size;
  .journal-tabs {
    display: flex;
    gap: 20px;
    margin-bottom: 16px;
    border-bottom: 1px solid var(--journal-border);
  }
  .journal-tabs .ant-btn {
    height: 40px;
    background: transparent;
    padding-inline: 3px;
    color: var(--journal-quiet);
    border-radius: 0;
    border: 0;
    border-bottom: 2px solid transparent;
  }
  .journal-tabs .ant-btn:is(:hover, :active, :focus-visible, [aria-pressed='true']) {
    color: var(--journal-accent);
    background: transparent;
  }
  .journal-tabs .ant-btn[aria-pressed='true'] {
    border-bottom-color: currentColor;
    font-weight: 500;
  }
  .ant-alert {
    margin-block: 12px;
  }
  .rule-layout {
    display: grid;
    grid-template-columns: minmax(0, 2fr) minmax(0, 3fr);
    gap: 14px;
    align-items: start;
  }
  .rule-select > span {
    display: block;
    font-size: 12px;
    margin-bottom: 5px;
    color: var(--journal-quiet);
  }
  .rule-select .ant-select {
    width: 100%;
  }
  .rule-box {
    border: 1px solid var(--journal-border);
    border-radius: 8px;
    background: var(--journal-surface);
    overflow: hidden;
    overflow-wrap: anywhere;
  }
  .rule-box > header,
  .rule-box th {
    background: var(--journal-head);
    font-size: 12px;
    font-weight: 600;
    text-align: start;
  }
  .rule-box > header {
    padding: 10px 13px;
  }
  .rule-box table {
    border-collapse: collapse;
    width: 100%;
    table-layout: fixed;
  }
  .rule-box th,
  .rule-box td {
    border-top: 1px solid var(--journal-line);
    padding: 10px 12px;
  }
  .rule-box th:first-child {
    width: 45%;
  }
  .rule-box td:last-child {
    color: var(--journal-quiet);
    font-size: 13px;
  }
  .rule-box td .ant-checkbox-wrapper {
    font-size: 13px;
  }
  .rule-hint {
    padding: 10px 13px;
    color: var(--journal-quiet);
    font-size: 13px;
  }
  .rule-note {
    margin: 8px 0;
    font-size: 12px;
    color: var(--journal-quiet);
  }
  @container (max-width:640px) {
    .rule-layout {
      grid-template-columns: minmax(0, 1fr);
      gap: 10px;
    }
    .rule-layout > [role='group'] > div:last-child {
      max-height: 30vh !important;
    }
    .rule-box th,
    .rule-box td {
      padding: 8px;
    }
    .rule-box th:first-child {
      width: 52%;
    }
  }
`;
