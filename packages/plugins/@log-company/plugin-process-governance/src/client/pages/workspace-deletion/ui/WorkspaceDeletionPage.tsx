/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { ArrowLeftOutlined } from '@ant-design/icons';
import { DataSourceProvider, useAPIClient, useApp } from '@nocobase/client';
import { Alert, App, Button, Card, Flex, Modal, Typography, theme } from 'antd';
import React, { useCallback, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { WORKSPACE_PATH } from '../../../../shared/workspace';
import {
  WORKSPACE_DELETION_LIMIT,
  type WorkspaceDeletionInput,
  type WorkspaceDeletionPreview,
  type WorkspaceDeletionRecord,
} from '../../../../shared/workspaceDeletion';
import {
  deletionRecordNumbers,
  WorkspaceDeletionEffects,
  workspaceDeletionError,
} from '../../../entities/workspace-deletion';
import { useWorkspaceDeletionPermissions } from '../../../features/workspace-actions';
import { notifyWorkspaceChanged } from '../../../shared/lib';
import { WorkspaceDeletionApi } from '../api/WorkspaceDeletionApi';
import { useDeletionPage } from '../model/useDeletionPage';
import { useDeletionSelection } from '../model/useDeletionSelection';
import { DeletionList, ProcessChoice, RunChoice, ShipmentChoice } from './WorkspaceDeletionRecords';
import './workspaceDeletion.less';

function SelectionSummary({
  records,
  label,
  vehicles,
}: {
  records: readonly WorkspaceDeletionRecord[];
  label: string;
  vehicles?: boolean;
}) {
  if (!records.length) return null;
  return (
    <Flex vertical gap={2}>
      <Typography.Text strong>
        {label} ({records.length})
      </Typography.Text>
      <Typography.Text type="secondary">{deletionRecordNumbers(records, vehicles)}</Typography.Text>
    </Flex>
  );
}

export function WorkspaceDeletionPage() {
  return (
    <DataSourceProvider dataSource="main">
      <WorkspaceDeletionContent />
    </DataSourceProvider>
  );
}

function WorkspaceDeletionContent() {
  const client = useAPIClient();
  const api = useMemo(() => new WorkspaceDeletionApi(client), [client]);
  const { flowEngine } = useApp();
  const { message } = App.useApp();
  const navigate = useNavigate();
  const { token } = theme.useToken();
  const { canReadProcesses, canReadRuns, canReadShipments, canOpen } = useWorkspaceDeletionPermissions();
  const canGroup = canReadProcesses && canReadRuns && canReadShipments;
  const [review, setReview] = useState<{ selection: WorkspaceDeletionInput; preview: WorkspaceDeletionPreview }>();
  const [isReviewing, setReviewing] = useState(false);
  const [isDeleting, setDeleting] = useState(false);
  const [error, setError] = useState<string>();
  const operation = useRef(false);
  const loadRuns = useCallback((page: number) => api.groups(page, canGroup), [api, canGroup]);
  const loadShipments = useCallback((page: number) => api.standaloneShipments(page), [api]);
  const runs = useDeletionPage(canOpen && canReadRuns ? loadRuns : undefined);
  const standalone = useDeletionPage(canOpen && canReadShipments ? loadShipments : undefined);
  const isBusy = isReviewing || Boolean(review) || isDeleting;

  const { input, selected, processes, reset, processSelection, runSelection, shipmentSelection } = useDeletionSelection(
    isBusy,
    setError,
  );
  const { total } = selected;

  function goBack() {
    navigate(WORKSPACE_PATH);
  }

  async function openReview() {
    if (!total || operation.current || review) return;
    operation.current = true;
    setReviewing(true);
    setError(undefined);
    try {
      const preview = await api.preview(input);
      if (
        processes.size &&
        (preview.processNumbers?.length !== processes.size ||
          preview.runs.length !== selected.runs.size ||
          preview.shipments.length !== selected.shipments.size ||
          preview.runs.some(({ id }) => !selected.runs.has(id)) ||
          preview.shipments.some(({ id }) => !selected.shipments.has(id)))
      ) {
        setError('Состав процесса изменился. Обновите список и отметьте процессы заново.');
        return;
      }
      setReview({ selection: input, preview });
    } catch (reason) {
      setError(workspaceDeletionError(reason, 'Не удалось проверить удаление. Повторите попытку.'));
    } finally {
      operation.current = false;
      setReviewing(false);
    }
  }

  async function confirmDeletion() {
    if (!review || operation.current) return;
    operation.current = true;
    setDeleting(true);
    try {
      await api.remove(review.selection, review.preview.revision);
      notifyWorkspaceChanged(flowEngine);
      message.success('Выбранные записи удалены.');
      goBack();
    } catch (reason) {
      setError(workspaceDeletionError(reason, 'Не удалось удалить записи. Повторите попытку.'));
    } finally {
      operation.current = false;
      setDeleting(false);
      setReview(undefined);
    }
  }

  const numberOfStandalone = standalone.current?.data?.total;

  return (
    <main
      className="workspace-deletion"
      style={
        {
          background: token.colorBgLayout,
          '--workspace-deletion-selection': token.colorPrimaryBorder,
          '--workspace-deletion-border': token.colorBorderSecondary,
        } as React.CSSProperties
      }
    >
      <div className="workspace-deletion__content">
        <header className="workspace-deletion__header">
          <Button type="text" icon={<ArrowLeftOutlined />} disabled={isBusy} onClick={goBack}>
            К рабочему списку
          </Button>
          <Typography.Title level={1}>Удаление процессов, ТС и карточек ДТ</Typography.Title>
          <Typography.Text type="secondary">Отметьте записи и проверьте последствия перед удалением.</Typography.Text>
        </header>
        {error && <Alert className="workspace-deletion__error" type="error" showIcon message={error} />}
        {!canOpen ? (
          <Alert type="warning" showIcon message="У вас нет права удалять ТС или карточки ДТ." />
        ) : !canReadRuns && !canReadShipments ? (
          <Alert type="warning" showIcon message="У вас нет права просматривать списки ТС и карточек ДТ." />
        ) : (
          <div className="workspace-deletion__layout">
            <Flex vertical gap="large">
              {canReadRuns && (
                <section aria-labelledby="workspace-deletion-runs">
                  <div className="workspace-deletion__section-heading">
                    <Typography.Title id="workspace-deletion-runs" level={4}>
                      {canGroup ? 'Процессы и транспортные средства' : 'Транспортные средства'}
                    </Typography.Title>
                  </div>
                  <DeletionList
                    state={runs}
                    paginationLabel={canGroup ? 'Страницы процессов и ТС' : 'Страницы ТС'}
                    empty="Нет ТС."
                    error={canGroup ? 'Не удалось загрузить процессы и ТС.' : 'Не удалось загрузить ТС.'}
                  >
                    {(rows) =>
                      rows.map(({ process, runs: vehicles }) => {
                        const choices = vehicles.map((run) => (
                          <RunChoice
                            key={run.id}
                            run={run}
                            api={api}
                            canReadShipments={canReadShipments}
                            runSelection={runSelection}
                            shipmentSelection={shipmentSelection}
                          />
                        ));
                        return process ? (
                          <Card key={process.id} size="small">
                            <Flex vertical gap="small">
                              <ProcessChoice process={process} selection={processSelection} />
                              {choices}
                            </Flex>
                          </Card>
                        ) : (
                          choices
                        );
                      })
                    }
                  </DeletionList>
                </section>
              )}
              {canReadShipments && (
                <section aria-labelledby="workspace-deletion-standalone">
                  <div className="workspace-deletion__section-heading">
                    <Typography.Title id="workspace-deletion-standalone" level={4}>
                      Карточки ДТ без ТС
                    </Typography.Title>
                    {numberOfStandalone !== undefined && (
                      <Typography.Text type="secondary">{numberOfStandalone}</Typography.Text>
                    )}
                  </div>
                  <DeletionList
                    state={standalone}
                    paginationLabel="Страницы карточек ДТ без ТС"
                    empty="Карточек ДТ без ТС нет."
                    error="Не удалось загрузить карточки ДТ без ТС."
                  >
                    {(rows) =>
                      rows.map((row) => (
                        <Card key={row.id} size="small">
                          <ShipmentChoice row={row} selection={shipmentSelection} />
                        </Card>
                      ))
                    }
                  </DeletionList>
                </section>
              )}
            </Flex>
            <aside className="workspace-deletion__summary" aria-labelledby="workspace-deletion-selection">
              <Card size="small" title={<span id="workspace-deletion-selection">Выбрано к удалению</span>}>
                <Flex vertical gap="middle" aria-live="polite" className="workspace-deletion__selected">
                  {total ? (
                    <>
                      <SelectionSummary records={[...processes.values()]} label="Процессы целиком" />
                      <SelectionSummary records={[...selected.runs.values()]} label="Транспортные средства" vehicles />
                      <SelectionSummary records={[...selected.shipments.values()]} label="Карточки ДТ" />
                    </>
                  ) : (
                    <Typography.Text type="secondary">Отметьте процесс, ТС или карточку ДТ в списке.</Typography.Text>
                  )}
                  {total >= WORKSPACE_DELETION_LIMIT && (
                    <Typography.Text type="secondary">
                      Достигнут предел выбора ({WORKSPACE_DELETION_LIMIT}).
                    </Typography.Text>
                  )}
                </Flex>
                <Flex vertical gap="small">
                  <Button type="primary" disabled={!total || isDeleting} loading={isReviewing} onClick={openReview}>
                    Удалить
                  </Button>
                  {total > 0 && (
                    <Button type="text" disabled={isBusy} onClick={reset}>
                      Снять выбор
                    </Button>
                  )}
                </Flex>
              </Card>
            </aside>
          </div>
        )}
      </div>
      <Modal
        open={Boolean(review)}
        title="Подтвердите удаление"
        okText="Удалить выбранное"
        cancelText="Вернуться к выбору"
        confirmLoading={isDeleting}
        keyboard={!isDeleting}
        closable={!isDeleting}
        maskClosable={!isDeleting}
        okButtonProps={{ danger: true }}
        cancelButtonProps={{ disabled: isDeleting, autoFocus: true }}
        onCancel={() => {
          if (!isDeleting) setReview(undefined);
        }}
        onOk={confirmDeletion}
      >
        {review && <WorkspaceDeletionEffects preview={review.preview} />}
      </Modal>
    </main>
  );
}
