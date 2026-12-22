/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React from 'react';

export function transportIcon(type: unknown): React.ReactNode {
  const paths =
    type === 'rail' ? (
      <>
        <rect x="6" y="2" width="12" height="16" rx="3" />
        <path d="M6 10h12M12 3v7M8 21l2-3m6 3-2-3" />
        <circle cx="9" cy="14" r=".6" />
        <circle cx="15" cy="14" r=".6" />
      </>
    ) : type === 'air' ? (
      <path d="m21 3-6 9 1 7-2 2-3-7-5 4-2-1 4-6-6-3 2-2 7 1 8-6Z" />
    ) : type === 'sea' ? (
      <>
        <path d="M3 13l9-4 9 4-3 6H6Zm4-2V6h10v5M10 6V3h4v3M2 21l3-1 3 1 4-1 4 1 3-1 3 1" />
      </>
    ) : (
      <>
        <path d="M2 5h12v12H2Zm12 5h4l4 4v3h-8M17 10v4h5" />
        <circle cx="6" cy="18" r="2" />
        <circle cx="18" cy="18" r="2" />
      </>
    );
  return (
    <svg
      viewBox="0 0 24 24"
      style={{ display: 'block' }}
      width="1.25em"
      height="1.25em"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths}
    </svg>
  );
}
