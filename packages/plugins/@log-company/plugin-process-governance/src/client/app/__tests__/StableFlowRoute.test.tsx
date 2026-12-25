/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { StableFlowRoute } from '../ui/StableFlowRoute';

const root = '/admin/lclogworkspace';
const run = root + '/view/lcwsrecordpopup/tab/lcwsrundiscussiontab/filterbytk/12%3A0';
const shipment = root + '/view/lcwsshippagepopup/tab/lcwsshipmentfulltab/filterbytk/7/sourceid/12';

vi.mock('@nocobase/client', () => ({
  useCurrentRoute: () => ({ schemaUid: 'lclogworkspace' }),
  useKeepAlive: () => ({ active: true }),
  FlowRoute: () => null,
}));
vi.mock('@nocobase/flow-engine', () => ({
  observer: (component: React.ComponentType) => component,
  useFlowEngine: () => ({ context: { route: { params: { name: 'lclogworkspace' } } } }),
}));

function Navigation() {
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  function openSteps() {
    // FlowRoute recreates the history stack from pathname on a direct popup visit.
    navigate(root, { replace: true });
    navigate(pathname);
  }
  return (
    <>
      <output>{pathname + search}</output>
      <button onClick={openSteps}>Открыть по шагам</button>
      <button onClick={() => navigate(-1)}>Назад</button>
      <button onClick={() => navigate(run)}>Открыть ТС</button>
      <StableFlowRoute />
    </>
  );
}

function open(link: string) {
  render(
    <MemoryRouter initialEntries={[link]}>
      <Navigation />
    </MemoryRouter>,
  );
}

describe('workspace discussion links', () => {
  it.each([run, shipment])('retains the comment only for the first visit to %s', (path) => {
    const link = path + '?discussionComment=9007199254740993';
    open(link);
    fireEvent.click(screen.getByText('Открыть по шагам'));
    expect(screen.getByRole('status').textContent).toBe(link);
    fireEvent.click(screen.getByText('Назад'));
    expect(screen.getByRole('status').textContent).toBe(root);
    fireEvent.click(screen.getByText('Открыть ТС'));
    expect(screen.getByRole('status').textContent).toBe(run);
  });

  it('does not apply the target to a different popup', () => {
    open(shipment + '?discussionComment=13');
    fireEvent.click(screen.getByText('Открыть ТС'));
    expect(screen.getByRole('status').textContent).toBe(run);
  });

  it('does not restore unrelated or malformed parameters', () => {
    open(run + '?discussionComment=-1&hidden=other');
    fireEvent.click(screen.getByText('Открыть по шагам'));
    expect(screen.getByRole('status').textContent).toBe(run);
  });
});
