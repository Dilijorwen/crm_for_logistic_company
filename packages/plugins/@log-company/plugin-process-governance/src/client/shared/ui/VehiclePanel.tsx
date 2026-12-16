/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React, { createContext, useContext, useEffect, useState } from 'react';

const DocumentsEnabled = createContext(true);

export function VehiclePanel({
  active,
  saving,
  children,
}: React.PropsWithChildren<{ active: boolean; saving: boolean }>) {
  const [opened, setOpened] = useState(false);
  useEffect(() => {
    if (active) setOpened(true);
  }, [active]);
  return (
    <div
      hidden={!active}
      ref={(node) => {
        if (node) node.inert = saving;
      }}
      aria-busy={saving}
    >
      <DocumentsEnabled.Provider value={active || opened}>{children}</DocumentsEnabled.Provider>
    </div>
  );
}

// File uploads retain temporary tokens until save or close, including on hidden tabs.
export function VehicleDocuments({ children }: React.PropsWithChildren) {
  return useContext(DocumentsEnabled) ? <>{children}</> : null;
}
