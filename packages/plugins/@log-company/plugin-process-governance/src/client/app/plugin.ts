/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { ReexportVehicleFieldModel } from './ui/ReexportVehicleFieldModel';
import { ProcessNumberField, ProcessDisplayNumberField } from './ui/DecimalFields';
import { AdminLayout, Plugin, NumberFieldModel, DisplayNumberFieldModel } from '@nocobase/client';
import enUS from '../../locale/en-US.json';
import ruRU from '../../locale/ru-RU.json';
import { StableFlowRoute } from './ui/StableFlowRoute';
import { WorkspaceAdminLayout } from './ui/WorkspaceAdminLayout';
import {
  LogisticsPage,
  LogisticsWorkspaceDeleteRunActionModel,
  LogisticsWorkspaceLinksActionModel,
  LogisticsWorkspaceRunActionModel,
  LogisticsWorkspaceShipmentActionModel,
} from '../pages/logistics';
import {
  LogisticsWorkspaceNewRunActionModel,
  LogisticsWorkspaceAddActionModel,
  LogisticsWorkspaceNewShipmentActionModel,
  LogisticsWorkspaceBulkDeleteActionModel,
  LogisticsWorkspaceOpenDeletionActionModel,
  LogisticsWorkspaceRecordFieldModel,
  LogisticsWorkspaceShipmentAddActionModel,
  LogisticsWorkspaceDisassociateActionModel,
  LogisticsWorkspaceAssociateActionModel,
  LogisticsWorkspaceVehicleSectionModel,
  LogisticsWorkspacePopupActionModel,
} from '../features/workspace-actions';
import {
  LogisticsWorkspaceContextBlockModel,
  LogisticsWorkspaceTabsBlockModel,
  LogisticsWorkspaceSectionPageModel,
} from '../widgets/workspace-context';
import { LogisticsWorkspaceHistoryBlockModel } from '../widgets/workspace-history';
import { LogisticsWorkspaceShipmentsBlockModel } from '../widgets/workspace-shipments';
import { LogisticsWorkspaceTableBlockModel } from '../widgets/workspace-table';
import {
  LogisticsWorkspaceShipmentEditFormModel,
  LogisticsWorkspaceShipmentSectionsGridModel,
} from '../widgets/workspace-shipment-page';
import { WorkspaceDeletionPage } from '../pages/workspace-deletion';
import { ProcessReportsPage } from '../pages/process-reports';
import { WORKSPACE_DELETION_PATH, WORKSPACE_REPORTS_PATH } from '../../shared/workspace';
import { LogisticsWorkspaceRunDocumentsModel } from '../features/scoped-native-block';
import { RunTreeActionModel } from '../widgets/run-tree';
import { RunTreeBlockModel } from '../widgets/run-tree';
import {
  ShipmentSynchronizedEditFormModel,
  LogisticsWorkspaceCreateFormModel,
  LogisticsWorkspaceScopedSelectFieldModel,
  LogisticsWorkspaceShipmentFieldsGridModel,
  LogisticsWorkspaceShipmentFoldGridModel,
  LogisticsWorkspaceShipmentSubformModel,
} from '../features/synchronize-shipment-form';

const NAMESPACE = '@log-company/plugin-process-governance';

export class PluginProcessGovernanceClient extends Plugin {
  async afterAdd(): Promise<void> {
    // FlowEngine caches missing classes as error models, so register custom models before load hooks run.
    this.flowEngine.registerModels({
      ReexportVehicleFieldModel,
      LogisticsWorkspaceCreateFormModel,
      LogisticsWorkspaceVehicleSectionModel,
      LogisticsWorkspaceScopedSelectFieldModel,
      LogisticsWorkspaceShipmentFieldsGridModel,
      LogisticsWorkspaceShipmentSubformModel,
      LogisticsWorkspaceShipmentFoldGridModel,
      LogisticsWorkspaceRunDocumentsModel,
      RunTreeBlockModel,
      RunTreeActionModel,
      LogisticsWorkspaceNewRunActionModel,
      LogisticsWorkspaceAddActionModel,
      LogisticsWorkspaceNewShipmentActionModel,
      LogisticsWorkspaceBulkDeleteActionModel,
      LogisticsWorkspaceOpenDeletionActionModel,
      LogisticsWorkspaceRecordFieldModel,
      LogisticsWorkspaceShipmentAddActionModel,
      LogisticsWorkspaceDisassociateActionModel,
      LogisticsWorkspaceAssociateActionModel,
      LogisticsWorkspacePopupActionModel,
      LogisticsWorkspaceContextBlockModel,
      LogisticsWorkspaceSectionPageModel,
      LogisticsWorkspaceShipmentsBlockModel,
      LogisticsWorkspaceHistoryBlockModel,
      LogisticsWorkspaceTableBlockModel,
      LogisticsWorkspaceShipmentEditFormModel,
      LogisticsWorkspaceShipmentSectionsGridModel,
      LogisticsWorkspaceTabsBlockModel,
      LogisticsWorkspaceRunActionModel,
      LogisticsWorkspaceLinksActionModel,
      LogisticsWorkspaceShipmentActionModel,
      LogisticsWorkspaceDeleteRunActionModel,
    });
  }

  async unload(): Promise<void> {
    if (this.app.getComponent('AdminLayout') === WorkspaceAdminLayout) this.app.addComponents({ AdminLayout });
    if (this.flowEngine.getModelClass('NumberFieldModel') === ProcessNumberField)
      this.flowEngine.registerModels({ NumberFieldModel });
    if (this.flowEngine.getModelClass('DisplayNumberFieldModel') === ProcessDisplayNumberField)
      this.flowEngine.registerModels({ DisplayNumberFieldModel });
  }

  async load(): Promise<void> {
    if (this.flowEngine.getModelClass('NumberFieldModel') === NumberFieldModel)
      this.flowEngine.registerModels({ NumberFieldModel: ProcessNumberField });
    if (this.flowEngine.getModelClass('DisplayNumberFieldModel') === DisplayNumberFieldModel)
      this.flowEngine.registerModels({ DisplayNumberFieldModel: ProcessDisplayNumberField });
    this.app.addComponents({ FlowRoute: StableFlowRoute, AdminLayout: WorkspaceAdminLayout });
    this.flowEngine.registerModels({ EditFormModel: ShipmentSynchronizedEditFormModel });
    this.app.router.add('admin.logistics-delete', {
      path: WORKSPACE_DELETION_PATH,
      Component: WorkspaceDeletionPage,
    });
    this.app.router.add('admin.process-reports', {
      path: WORKSPACE_REPORTS_PATH,
      Component: ProcessReportsPage,
    });
    this.app.i18n.addResources('en-US', NAMESPACE, enUS);
    this.app.i18n.addResources('ru-RU', NAMESPACE, ruRU);
    this.app.router.add('admin.customs-clearance', {
      path: '/admin/customs-clearance',
      Component: LogisticsPage,
    });
  }
}

export default PluginProcessGovernanceClient;
