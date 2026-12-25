/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React, { createContext, useContext, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useWorkspaceCargo } from './WorkspaceCargo';

const DocumentsEnabled = createContext(true);
export const VehicleActionsTarget = createContext<HTMLDivElement | null | undefined>(undefined);
const PanelState = createContext<{ active: boolean; saving: boolean } | null>(null);

function setBusy(node: HTMLDivElement | null, saving: boolean) {
  if (node) node.inert = saving;
}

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
    <div hidden={!active} ref={(node) => setBusy(node, saving)} aria-busy={saving}>
      <PanelState.Provider value={{ active, saving }}>
        <DocumentsEnabled.Provider value={active || opened}>{children}</DocumentsEnabled.Provider>
      </PanelState.Provider>
    </div>
  );
}

interface NativeFormProps {
  grid: React.ReactNode;
  actions?: React.ReactNode;
}

// Keep the native actions inside their own form context even when displayed in the page header.
export function VehicleForm({ form, hidden }: { form: React.ReactElement<NativeFormProps>; hidden?: boolean }) {
  const target = useContext(VehicleActionsTarget);
  const panel = useContext(PanelState);
  const cargo = useWorkspaceCargo();
  if (target === undefined || !panel) return form;
  const saving = panel.saving || Boolean(cargo?.saving);
  return React.cloneElement(form, {
    actions: null,
    grid: (
      <>
        {form.props.grid}
        {target &&
          createPortal(
            <div
              hidden={!panel.active || hidden || Boolean(cargo?.activeOrderId)}
              ref={(node) => setBusy(node, saving)}
              aria-busy={saving}
            >
              {form.props.actions}
            </div>,
            target,
          )}
      </>
    ),
  });
}

// File uploads retain temporary tokens until save or close, including on hidden tabs.
export function VehicleDocuments({ children }: React.PropsWithChildren) {
  return useContext(DocumentsEnabled) ? <>{children}</> : null;
}
