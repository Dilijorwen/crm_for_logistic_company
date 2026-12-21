/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { DeleteOutlined, EditOutlined, LinkOutlined, PlusOutlined } from '@ant-design/icons';
import { ActionModel, ActionSceneEnum, useAPIClient } from '@nocobase/client';
import { App, Button, type ButtonProps } from 'antd';
import React, { useCallback, useState } from 'react';
import { confirmWorkspaceDeletion, workspaceDeletionError } from '../../../entities/workspace-deletion';
import {
  refreshWorkspace,
  useWorkspaceShipmentModal,
  useWorkspaceRunModal,
  workspaceIds,
  type RunActionMode,
} from '../model/useWorkspaceServices';
import { useLogisticsPermissions } from '../model/useLogisticsPermissions';
import { isLogisticsWorkspaceContext } from '../model/workspaceRecord';
import { RunModal } from './RunModal';
import { ShipmentFormModal } from './ShipmentFormModal';
import './styles.less';

type WorkspaceButtonProps = ButtonProps & { title?: React.ReactNode; icon?: unknown };

function buttonProps(model: ActionModel): { title: React.ReactNode; props: ButtonProps } {
  const props = model.props as WorkspaceButtonProps;
  const { title, icon: _icon, ...rest } = props;
  return { title, props: rest };
}

const runButtons = {
  create: { label: 'Новое транспортное средство', Icon: PlusOutlined },
  run: { label: 'Транспортное средство', Icon: EditOutlined },
  shipments: { label: 'Поставки', Icon: LinkOutlined },
};

function RunAction({ model, mode }: { model: ActionModel; mode: RunActionMode }) {
  const { title, props } = buttonProps(model);
  const { loading, canOpen, openModal, modal } = useWorkspaceRunModal(model, mode);
  const { label, Icon } = runButtons[mode];

  return (
    <>
      <Button
        {...props}
        type={props.type || (mode === 'create' ? 'primary' : 'link')}
        icon={<Icon aria-hidden />}
        loading={loading}
        disabled={!canOpen || props.disabled}
        onClick={openModal}
      >
        {title || label}
      </Button>
      <RunModal {...modal} initialTab={mode === 'create' ? undefined : mode} />
    </>
  );
}

function ShipmentAction({ model }: { model: LogisticsWorkspaceShipmentActionModel }) {
  const { loading, canOpen, openModal, modal } = useWorkspaceShipmentModal(model);
  const { title, props } = buttonProps(model);

  return (
    <>
      <Button
        {...props}
        type={props.type || 'link'}
        icon={<EditOutlined aria-hidden />}
        loading={loading}
        disabled={!canOpen || props.disabled}
        onClick={openModal}
      >
        {title || 'Поставка'}
      </Button>
      <ShipmentFormModal {...modal} />
    </>
  );
}

function DeleteRunAction({ model }: { model: LogisticsWorkspaceDeleteRunActionModel }) {
  const { message, modal } = App.useApp();
  const api = useAPIClient();
  const permissions = useLogisticsPermissions();
  const ids = workspaceIds(model);
  const { title, props } = buttonProps(model);
  const [isDeleting, setDeleting] = useState(false);

  const deleteRun = useCallback(async () => {
    if (!ids || isDeleting) return;
    setDeleting(true);
    try {
      if (!(await confirmWorkspaceDeletion(api, modal, { runIds: [ids.runId], shipmentIds: [] }))) return;
      message.success('ТС удалено');
      await refreshWorkspace(model).catch(() => {
        message.warning('Не удалось обновить список ТС.');
      });
    } catch (reason) {
      message.error(workspaceDeletionError(reason, 'Не удалось удалить ТС.'));
    } finally {
      setDeleting(false);
    }
  }, [api, ids, isDeleting, message, modal, model]);

  return (
    <Button
      {...props}
      type={props.type || 'link'}
      danger
      icon={<DeleteOutlined aria-hidden />}
      loading={isDeleting}
      disabled={!ids || !permissions.canDeleteRun(ids.runId) || props.disabled}
      onClick={deleteRun}
    >
      {title || 'Удалить'}
    </Button>
  );
}

export class LogisticsWorkspaceNewRunActionModel extends ActionModel {
  static scene = ActionSceneEnum.collection;

  defaultProps: WorkspaceButtonProps = { type: 'primary', title: 'Новое транспортное средство', icon: 'PlusOutlined' };

  getAclActionName() {
    return 'view';
  }

  render() {
    return <RunAction model={this} mode="create" />;
  }
}

LogisticsWorkspaceNewRunActionModel.define({
  label: 'Новое транспортное средство',
  sort: 61,
  hide: (context) => !isLogisticsWorkspaceContext(context),
});

export class LogisticsWorkspaceRunActionModel extends ActionModel {
  static scene = ActionSceneEnum.record;

  defaultProps: WorkspaceButtonProps = { type: 'link', title: 'Транспортное средство', icon: 'EditOutlined' };

  getAclActionName() {
    return 'view';
  }

  render() {
    return <RunAction model={this} mode="run" />;
  }
}

LogisticsWorkspaceRunActionModel.define({
  label: 'Открыть ТС',
  sort: 56,
  hide: (context) => !isLogisticsWorkspaceContext(context),
});

export class LogisticsWorkspaceLinksActionModel extends ActionModel {
  static scene = ActionSceneEnum.record;

  defaultProps: WorkspaceButtonProps = { type: 'link', title: 'Поставки', icon: 'LinkOutlined' };

  getAclActionName() {
    return 'view';
  }

  render() {
    return <RunAction model={this} mode="shipments" />;
  }
}

LogisticsWorkspaceLinksActionModel.define({
  label: 'Поставки ТС',
  sort: 57,
  hide: (context) => !isLogisticsWorkspaceContext(context),
});

export class LogisticsWorkspaceShipmentActionModel extends ActionModel {
  static scene = ActionSceneEnum.record;

  defaultProps: WorkspaceButtonProps = { type: 'link', title: 'Поставка', icon: 'EditOutlined' };

  getAclActionName() {
    return 'view';
  }

  render() {
    return <ShipmentAction model={this} />;
  }
}

LogisticsWorkspaceShipmentActionModel.define({
  label: 'Открыть поставку',
  sort: 58,
  hide: (context) => !isLogisticsWorkspaceContext(context),
});

export class LogisticsWorkspaceDeleteRunActionModel extends ActionModel {
  static scene = ActionSceneEnum.record;

  defaultProps: WorkspaceButtonProps = { type: 'link', title: 'Удалить', icon: 'DeleteOutlined', danger: true };

  getAclActionName() {
    return 'view';
  }

  render() {
    return <DeleteRunAction model={this} />;
  }
}

LogisticsWorkspaceDeleteRunActionModel.define({
  label: 'Удалить ТС',
  sort: 59,
  hide: (context) => !isLogisticsWorkspaceContext(context),
});
