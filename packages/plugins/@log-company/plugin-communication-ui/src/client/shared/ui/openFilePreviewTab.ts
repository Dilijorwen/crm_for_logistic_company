/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type React from 'react';
import { createRoot } from 'react-dom/client';

export function openFilePreviewTab(name: string, render: (close: () => void) => React.ReactElement) {
  const tab = window.open('about:blank', '_blank');
  if (!tab) return false;
  tab.opener = null;
  tab.document.title = name;
  tab.document.documentElement.lang = 'ru';
  const style = tab.document.createElement('style');
  style.textContent =
    ':root{color-scheme:light dark;font:15px system-ui}body{margin:16px}header{display:flex;align-items:center;gap:12px;margin-bottom:16px}strong{flex:1;overflow-wrap:anywhere}button,select{font:inherit;padding:5px 12px}table{border-collapse:collapse}td{border:1px solid GrayText;padding:4px 8px;white-space:pre-wrap}object{height:calc(100vh - 100px)!important}';
  tab.document.head.append(style);
  const root = createRoot(tab.document.body.appendChild(tab.document.createElement('main')));
  tab.addEventListener('pagehide', () => root.unmount(), { once: true });
  root.render(render(() => tab.close()));
  return true;
}
