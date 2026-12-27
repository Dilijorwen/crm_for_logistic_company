/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Plugin } from '@nocobase/server';
import type { Transaction } from '@nocobase/database';
import { AssignImmutableNumber } from '../../application/logistics/AssignImmutableNumber';
import { CaptureLogisticsSnapshot } from '../../application/logistics/CaptureLogisticsSnapshot';
import { NormalizeShipmentNumericFields } from '../../application/logistics/NormalizeShipmentNumericFields';
import { RecordLogisticsCreated } from '../../application/logistics/RecordLogisticsCreated';
import { RecordLogisticsFieldChanges } from '../../application/logistics/RecordLogisticsFieldChanges';
import { RecordLogisticsRelationChange } from '../../application/logistics/RecordLogisticsRelationChange';
import { assertDistinctEmployees, assertEmployeeRole, type EmployeeRole } from '../../domain/logistics/RunEmployees';
import { requireTransportType } from '../../domain/logistics/TransportType';
import { assertContractLinkRemovable } from '../../domain/logistics/ShipmentContractPolicy';
import { ResolveRunVehicle } from '../../application/logistics/ResolveRunVehicle';
import { ValidateRunParents } from '../../application/logistics/ValidateRunParents';
import { ValidateShipmentContract } from '../../application/logistics/ValidateShipmentContract';
import { ValidateShipmentDeletion } from '../../application/logistics/ValidateShipmentDeletion';
import type {
  LogisticsRepository,
  LogisticsTransaction,
  LogisticsValuesSnapshot,
} from '../../application/logistics/ports/LogisticsRepository';
import { LogisticsError } from '../../domain/logistics/LogisticsError';
import type { LogisticsEntityKind } from '../../domain/logistics/LogisticsHistory';
import { normalizeVehicleRegistrationNumber } from '../../domain/logistics/VehicleRegistrationNumber';
import { extractIdentifier, sameIdentifier, uniqueIdentifiers, type EntityId } from '../../domain/shared/Identifiers';
import { asRecord, httpError } from '../actionValues';
import { registerRelationHooks } from './registerRelationHooks';
import { DEFAULT_LOGISTICS_STATUS, LOGISTICS_COLLECTIONS } from '../../../shared/logistics';
import { WORKSPACE_CARGO_ORDER_IDS, WORKSPACE_CARGO_ORDERS } from '../../../shared/workspace';
import { asLogisticsHttpError, runShipmentConflict } from '../logistics/LogisticsHttpError';
import { runShipmentSnapshot } from '../processAnchor';
import { runShipmentIds } from '../../infrastructure/persistence/nocobase/runShipmentIds';

interface NocoBaseModel {
  isNewRecord?: boolean;
  dataValues?: Record<string, unknown>;
  constructor?: { name?: string };
  get(key: string): unknown;
  set(key: string, value: unknown): void;
  previous?(key: string): unknown;
}

interface HookOptions {
  transaction?: LogisticsTransaction;
  originalAttributes?: unknown[];
  context?: unknown;
  inputValues?: unknown;
  values?: unknown;
  logisticsAuditInternal?: boolean;
}

export interface LogisticsHookActions {
  assignNumber: AssignImmutableNumber;
  resolveRunVehicle: ResolveRunVehicle;
  captureSnapshot: CaptureLogisticsSnapshot;
  normalizeShipmentNumericFields: NormalizeShipmentNumericFields;
  recordCreated: RecordLogisticsCreated;
  recordFieldChanges: RecordLogisticsFieldChanges;
  recordRelationChange: RecordLogisticsRelationChange;
  validateRunParents: ValidateRunParents;
  validateShipmentContract: ValidateShipmentContract;
  validateShipmentDeletion: ValidateShipmentDeletion;
}

interface RelationDescriptor {
  collection: string;
  entityField: string;
  relatedField: string;
  entityKind?: 'run' | 'shipment';
  relatedKind: 'run' | 'shipment' | 'user' | 'client';
  addedEvent: 'parent_added' | 'manager_added' | 'declarant_added' | 'shipment_attached' | 'client_added';
  removedEvent: 'parent_removed' | 'manager_removed' | 'declarant_removed' | 'shipment_detached' | 'client_removed';
  fieldName: string;
  fieldLabel: string;
}

const RELATIONS: RelationDescriptor[] = [
  {
    collection: 'shipment_chinese_clients',
    entityKind: 'shipment',
    entityField: 'shipment_id',
    relatedField: 'chinese_client_id',
    relatedKind: 'client',
    addedEvent: 'client_added',
    removedEvent: 'client_removed',
    fieldName: 'chinese_client',
    fieldLabel: 'Китайские клиенты',
  },
  {
    collection: LOGISTICS_COLLECTIONS.runParents,
    entityField: 'child_run_id',
    relatedField: 'parent_run_id',
    relatedKind: 'run',
    addedEvent: 'parent_added',
    removedEvent: 'parent_removed',
    fieldName: 'parent_runs',
    fieldLabel: 'Исходное ТС для реэкспорта',
  },
  {
    collection: LOGISTICS_COLLECTIONS.runManagers,
    entityField: 'transport_run_id',
    relatedField: 'user_id',
    relatedKind: 'user',
    addedEvent: 'manager_added',
    removedEvent: 'manager_removed',
    fieldName: 'managers',
    fieldLabel: 'Дополнительный менеджер',
  },
  {
    collection: LOGISTICS_COLLECTIONS.runDeclarants,
    entityField: 'transport_run_id',
    relatedField: 'user_id',
    relatedKind: 'user',
    addedEvent: 'declarant_added',
    removedEvent: 'declarant_removed',
    fieldName: 'declarants',
    fieldLabel: 'Дополнительный декларант',
  },
  {
    collection: LOGISTICS_COLLECTIONS.runShipments,
    entityField: 'transport_run_id',
    relatedField: 'shipment_id',
    relatedKind: 'shipment',
    addedEvent: 'shipment_attached',
    removedEvent: 'shipment_detached',
    fieldName: 'shipments',
    fieldLabel: 'Карточки ДТ',
  },
];

export class LogisticsHooks {
  private readonly preparedNewRecords = new WeakSet<object>();

  constructor(
    private readonly plugin: Plugin,
    private readonly repository: LogisticsRepository,
    private readonly actions: LogisticsHookActions,
  ) {}

  register(): void {
    this.registerVehicleHooks();
    this.registerRunReadProjection();
    this.registerEntityHooks('run', LOGISTICS_COLLECTIONS.runs, 'run_number');
    this.registerEntityHooks('shipment', LOGISTICS_COLLECTIONS.shipments, 'shipment_number');
    this.registerEmployeeValidation();
    this.registerNestedShipmentCompletion();
    this.registerRelationHooks();
    this.registerContractLinks();
    this.registerHistoryGuards();
  }

  private registerEmployeeValidation() {
    const checkRole = (role: EmployeeRole, user: unknown, options: HookOptions) => {
      const employee = extractIdentifier(user);
      if (employee === null) return;
      return this.mapDomainErrors(async () => {
        assertEmployeeRole(role, await this.repository.getEmployeeRoleTitles(employee, options.transaction));
      });
    };
    const check = async (
      role: EmployeeRole,
      vehicle: unknown,
      user: unknown,
      assignment: 'primary' | 'additional',
      options: HookOptions,
    ) => {
      const id = extractIdentifier(vehicle);
      const employee = extractIdentifier(user);
      if (id === null || employee === null) return;
      await this.mapDomainErrors(async () => {
        assertDistinctEmployees(
          role,
          await this.repository.hasRunEmployee(id, role, employee, assignment, options.transaction),
        );
      });
    };
    for (const collection of [
      LOGISTICS_COLLECTIONS.runs,
      LOGISTICS_COLLECTIONS.runManagers,
      LOGISTICS_COLLECTIONS.runDeclarants,
    ]) {
      this.plugin.db.on(
        collection + '.beforeBulkCreate',
        (_rows: NocoBaseModel[], options: { individualHooks?: boolean }) => {
          options.individualHooks = true;
        },
      );
      this.plugin.db.on(collection + '.beforeBulkUpdate', (options: { individualHooks?: boolean }) => {
        options.individualHooks = true;
      });
    }
    for (const role of ['manager', 'declarant'] as const) {
      const key = role + '_id';
      const collection = role === 'manager' ? LOGISTICS_COLLECTIONS.runManagers : LOGISTICS_COLLECTIONS.runDeclarants;
      for (const event of ['beforeCreate', 'beforeUpdate']) {
        this.plugin.db.on('transport_runs.' + event, (run: NocoBaseModel, options: HookOptions) => {
          // A change of role must not block editing unrelated fields on existing vehicles.
          if (event === 'beforeUpdate' && sameIdentifier(run.previous?.(key), run.get(key))) return;
          return checkRole(role, run.get(key), options);
        });
        this.plugin.db.on(collection + '.' + event, async (link: NocoBaseModel, options: HookOptions) => {
          const user = link.get('user_id');
          const run = link.get('transport_run_id');
          if (
            event === 'beforeUpdate' &&
            sameIdentifier(link.previous?.('user_id'), user) &&
            sameIdentifier(link.previous?.('transport_run_id'), run)
          )
            return;
          await checkRole(role, user, options);
          await check(role, run, user, 'primary', options);
        });
      }
      // A single save may swap the two employees. Check the resulting links after the replacement.
      this.plugin.db.on('transport_runs.afterUpdate', (run: NocoBaseModel, options: HookOptions) => {
        if (sameIdentifier(run.previous?.(key), run.get(key)) || role + 's' in asRecord(options.values)) return;
        return check(role, run.get('id'), run.get(key), 'additional', options);
      });
      this.plugin.db.on('transport_runs.afterSaveWithAssociations', (run: NocoBaseModel, options: HookOptions) => {
        if (!(role + 's' in asRecord(options.values))) return;
        return check(role, run.get('id'), run.get(key), 'additional', options);
      });
    }
  }

  private registerContractLinks(): void {
    for (const event of ['beforeBulkDestroy', 'beforeBulkUpdate']) {
      this.plugin.db.on(`importer_contracts.${event}`, (options: { individualHooks?: boolean }) => {
        options.individualHooks = true;
      });
    }
    for (const event of ['beforeDestroy', 'beforeUpdate']) {
      this.plugin.db.on(`importer_contracts.${event}`, async (model: NocoBaseModel, options: HookOptions) => {
        const updating = event === 'beforeUpdate';
        const previous = (field: string) => extractIdentifier(updating ? model.previous?.(field) : model.get(field));
        const contractId = previous('contract_id');
        const companyId = previous('importer_id');
        if (contractId === null || companyId === null) return;
        if (
          updating &&
          sameIdentifier(contractId, model.get('contract_id')) &&
          sameIdentifier(companyId, model.get('importer_id'))
        )
          return;
        const inUse = await this.repository.shipmentUsesContract(contractId, companyId, options.transaction);
        await this.mapDomainErrors(() => assertContractLinkRemovable(inUse));
      });
    }
  }

  private registerVehicleHooks(): void {
    for (const event of ['beforeCreate', 'beforeUpdate']) {
      this.plugin.db.on(`${LOGISTICS_COLLECTIONS.vehicles}.${event}`, (model: NocoBaseModel) => {
        try {
          model.set('registration_number', normalizeVehicleRegistrationNumber(model.get('registration_number')));
        } catch (error) {
          if (error instanceof LogisticsError) {
            throw asLogisticsHttpError(error);
          }
          throw error;
        }
      });
    }
  }

  /** Native nested writes omit the source repository's shipment completion events. */
  private registerNestedShipmentCompletion(): void {
    const pending = new WeakMap<NocoBaseModel, HookOptions>();
    this.plugin.db.on('shipments.beforeValidate', (shipment: NocoBaseModel, options: HookOptions) => {
      const action = asRecord(asRecord(options.context).action);
      if (action.resourceName !== LOGISTICS_COLLECTIONS.runs) return;
      const params = asRecord(action.params);
      if (params.workspaceUnified !== true && params.workspaceUnified !== 'true') return;
      if (options.inputValues || !pending.has(shipment)) pending.set(shipment, options);
    });
    this.plugin.db.on('transport_runs.afterSaveWithAssociations', async (run: NocoBaseModel) => {
      const shipments = run.get('shipments');
      if (!Array.isArray(shipments)) return;
      for (const shipment of shipments as NocoBaseModel[]) {
        const options = pending.get(shipment);
        if (!options) continue;
        pending.delete(shipment);
        const storedShipment = Object.prototype.hasOwnProperty.call(asRecord(options.inputValues), 'chinese_client')
          ? await this.plugin.db.getRepository('shipments').findOne({
              filterByTk: String(this.requiredIdentifier(shipment.get('id'), 'shipment')),
              fields: ['id', 'chinese_client_id'],
              transaction: options.transaction as Transaction,
            })
          : shipment;
        await this.plugin.db.emitAsync('shipments.afterSaveWithAssociations', storedShipment ?? shipment, options);
        const input = asRecord(options.inputValues);
        if (WORKSPACE_CARGO_ORDER_IDS in input || WORKSPACE_CARGO_ORDERS in input) {
          const handled = await this.plugin.db.emitAsync('logistics.saveShipmentCargo', {
            context: options.context,
            transaction: options.transaction,
            shipmentId: shipment.get('id'),
            orderIds: WORKSPACE_CARGO_ORDER_IDS in input ? input[WORKSPACE_CARGO_ORDER_IDS] : [],
            drafts: input[WORKSPACE_CARGO_ORDERS],
          });
          if (!handled) throw httpError(409, 'Модуль карго недоступен. Изменения отменены.');
        }
        if (!this.preparedNewRecords.has(shipment)) {
          await this.plugin.db.emitAsync('shipments.afterUpdateWithAssociations', shipment, options);
        }
      }
    });
  }

  private registerEntityHooks(entityKind: LogisticsEntityKind, collection: string, numberField: string): void {
    this.plugin.db.on(`${collection}.beforeValidate`, async (model: NocoBaseModel, options: HookOptions) => {
      if (entityKind === 'run' && (model.isNewRecord !== false || model.get('transport_type') !== undefined)) {
        await this.mapDomainErrors(() => {
          model.set('transport_type', requireTransportType(model.get('transport_type')));
        });
      }
      if (entityKind === 'shipment') {
        this.prepareShipmentAssociations(model, options);
        await this.mapDomainErrors(() => {
          this.prepareShipmentNumericFields(model, options);
        });
        await this.validateShipmentContract(model, options);
      }
      if (model.isNewRecord === false || this.preparedNewRecords.has(model)) {
        return;
      }
      await this.mapDomainErrors(async () => {
        model.set(
          numberField,
          await this.actions.assignNumber.execute({
            entityKind,
            isNewRecord: true,
            previousNumber: undefined,
            currentNumber: model.get(numberField),
            transaction: options.transaction,
          }),
        );
        if (entityKind === 'run') {
          await this.prepareRunVehicle(model, options, true);
        }
        if (entityKind === 'shipment') {
          if (!model.get('status')) {
            model.set('status', DEFAULT_LOGISTICS_STATUS);
          }
        }
        this.preparedNewRecords.add(model);
      });
    });

    this.plugin.db.on(`${collection}.beforeUpdate`, async (model: NocoBaseModel, options: HookOptions) => {
      await this.mapDomainErrors(async () => {
        const entityId = this.requiredIdentifier(model.get('id'), entityKind);
        const snapshot = entityKind === 'run' && runShipmentSnapshot.getStore();
        if (snapshot && snapshot.runId === String(entityId)) {
          if (!options.transaction) throw runShipmentConflict();
          const current = await runShipmentIds(this.plugin.db, entityId, options.transaction as Transaction);
          if (
            !current ||
            current.size !== snapshot.shipmentIds.size ||
            [...current].some((id) => !snapshot.shipmentIds.has(id))
          ) {
            throw runShipmentConflict();
          }
        }
        await this.actions.captureSnapshot.execute({
          entityKind,
          entityId,
          transaction: options.transaction,
          snapshotScope: options.transaction ?? options.context,
          fallbackSnapshot: this.previousSnapshot(model, entityKind),
        });
        model.set(
          numberField,
          await this.actions.assignNumber.execute({
            entityKind,
            isNewRecord: false,
            previousNumber: model.previous?.(numberField),
            currentNumber: model.get(numberField),
            transaction: options.transaction,
          }),
        );
        if (entityKind === 'run') {
          await this.prepareRunVehicle(model, options, false);
        }
      });
    });

    this.plugin.db.on(`${collection}.afterCreate`, async (model: NocoBaseModel, options: HookOptions) => {
      await this.actions.recordCreated.execute({
        entityKind,
        entityId: this.requiredIdentifier(model.get('id'), entityKind),
        transaction: options.transaction,
        context: options.context,
      });
    });

    this.plugin.db.on(
      `${collection}.afterUpdateWithAssociations`,
      async (model: NocoBaseModel, options: HookOptions) => {
        await this.actions.recordFieldChanges.execute({
          entityKind,
          entityId: this.requiredIdentifier(model.get('id'), entityKind),
          transaction: options.transaction,
          snapshotScope: options.transaction ?? options.context,
          context: options.context,
        });
      },
    );

    if (entityKind === 'shipment') {
      this.plugin.db.on(`${collection}.beforeDestroy`, async (model: NocoBaseModel, options: HookOptions) => {
        await this.mapDomainErrors(async () => {
          await this.actions.validateShipmentDeletion.execute(
            this.requiredIdentifier(model.get('id'), entityKind),
            options.transaction,
          );
        });
      });
    }
  }

  private registerRunReadProjection(): void {
    this.plugin.db.on('afterFind', async (instances: unknown, options: HookOptions = {}) => {
      // Sequelize removes virtual fields from the SQL projection after applying the requested field list.
      if (
        !instances ||
        (Array.isArray(options.originalAttributes) && !options.originalAttributes.includes('registration_number_input'))
      ) {
        return;
      }
      const records = (Array.isArray(instances) ? instances : [instances]).filter((record): record is NocoBaseModel =>
        this.isRunModel(record),
      );
      const runIds = records
        .map((record) => extractIdentifier(record.get('id')))
        .filter((id): id is EntityId => id !== null);
      if (!runIds.length) return;
      const registrationNumbers = await this.repository.getRunRegistrationNumbers(runIds, options.transaction);
      for (const record of records) {
        const runId = extractIdentifier(record.get('id'));
        if (runId === null) {
          continue;
        }
        const registrationNumber = registrationNumbers.get(String(runId));
        if (!registrationNumber) {
          continue;
        }
        record.set('registration_number_input', registrationNumber);
        if (record.dataValues) {
          record.dataValues.registration_number_input = registrationNumber;
        }
      }
    });
  }

  private isRunModel(value: unknown): value is NocoBaseModel {
    if (!value || typeof value !== 'object') {
      return false;
    }
    const model = value as Partial<NocoBaseModel>;
    if (typeof model.get !== 'function' || typeof model.set !== 'function') {
      return false;
    }
    const modelName = model.constructor?.name;
    return (
      modelName === LOGISTICS_COLLECTIONS.runs ||
      (!!modelName && this.plugin.db.getCollection(modelName)?.name === LOGISTICS_COLLECTIONS.runs)
    );
  }

  private registerRelationHooks(): void {
    for (const relation of RELATIONS) {
      registerRelationHooks(
        this.plugin.db,
        relation,
        (eventType, entityId, relatedId, { transaction, context }) =>
          this.actions.recordRelationChange.execute({
            entityId,
            relatedId,
            relatedKind: relation.relatedKind,
            ...(relation.entityKind ? { entityKind: relation.entityKind } : {}),
            eventType,
            fieldName: relation.fieldName,
            fieldLabel: relation.fieldLabel,
            transaction,
            context,
          }),
        relation.collection === LOGISTICS_COLLECTIONS.runParents ? this.validateParentLink.bind(this) : undefined,
      );
    }
  }

  private registerHistoryGuards(): void {
    for (const collection of [LOGISTICS_COLLECTIONS.runHistory, LOGISTICS_COLLECTIONS.shipmentHistory]) {
      this.plugin.db.on(`${collection}.beforeCreate`, async (_model: NocoBaseModel, options: HookOptions) => {
        if (!options.logisticsAuditInternal) {
          throw httpError(403, 'История создаётся автоматически и недоступна для ручного изменения.');
        }
      });
      this.plugin.db.on(`${collection}.beforeUpdate`, async () => {
        throw httpError(403, 'История неизменяема.');
      });
    }
  }

  private async prepareRunVehicle(model: NocoBaseModel, options: HookOptions, required: boolean): Promise<void> {
    const values = asRecord(options.inputValues ?? options.values);
    const hasInput = Object.prototype.hasOwnProperty.call(values, 'registration_number_input');
    const registrationNumber = hasInput ? values.registration_number_input : model.get('registration_number_input');
    if (!required && !hasInput && !registrationNumber) {
      return;
    }
    const resolved = await this.actions.resolveRunVehicle.execute({
      registrationNumber,
      transaction: options.transaction,
    });
    model.set('vehicle_id', resolved.vehicleId);
    model.set('registration_number_input', resolved.registrationNumber);
  }

  private prepareShipmentAssociations(model: NocoBaseModel, options: HookOptions): void {
    const values = asRecord(options.inputValues ?? options.values);
    this.projectAssociationIdentifier(model, values, 'chinese_client', 'chinese_client_id');
    this.projectAssociationIdentifier(model, values, 'company', 'company_id');
    this.projectAssociationIdentifier(model, values, 'contract_record', 'contract_id');
    this.projectAssociationIdentifier(model, values, 'customs_warehouse', 'customs_warehouse_id');
  }

  private prepareShipmentNumericFields(model: NocoBaseModel, options: HookOptions): void {
    const values = asRecord(options.inputValues ?? options.values);
    const normalizedValues = this.actions.normalizeShipmentNumericFields.execute(values);
    for (const [field, value] of Object.entries(normalizedValues)) {
      model.set(field, value);
    }
  }

  private projectAssociationIdentifier(
    model: NocoBaseModel,
    values: Record<string, unknown>,
    associationName: string,
    foreignKey: string,
  ): void {
    if (!Object.prototype.hasOwnProperty.call(values, associationName)) {
      return;
    }
    model.set(foreignKey, extractIdentifier(values[associationName]));
  }

  private async validateShipmentContract(model: NocoBaseModel, options: HookOptions): Promise<void> {
    await this.mapDomainErrors(async () => {
      await this.actions.validateShipmentContract.execute({
        companyId: extractIdentifier(model.get('company_id')),
        contractId: extractIdentifier(model.get('contract_id')),
        transaction: options.transaction,
      });
    });
  }

  private async validateParentLink(model: Pick<NocoBaseModel, 'get'>, options: HookOptions): Promise<void> {
    await this.mapDomainErrors(async () => {
      await this.actions.validateRunParents.execute({
        runId: extractIdentifier(model.get('child_run_id')),
        parentIds: uniqueIdentifiers([model.get('parent_run_id')]),
        transaction: options.transaction,
      });
    });
  }

  private previousSnapshot(model: NocoBaseModel, entityKind: LogisticsEntityKind): LogisticsValuesSnapshot {
    return this.repository.getTrackedFields(entityKind).reduce<LogisticsValuesSnapshot>((snapshot, field) => {
      snapshot[field.name] = model.previous?.(field.storageKey);
      return snapshot;
    }, {});
  }

  private requiredIdentifier(value: unknown, entityKind: LogisticsEntityKind): EntityId {
    const identifier = extractIdentifier(value);
    if (identifier === null) {
      throw new Error(
        entityKind === 'run' ? 'Идентификатор ТС отсутствует.' : 'Идентификатор карточки ДТ отсутствует.',
      );
    }
    return identifier;
  }

  private async mapDomainErrors(work: () => Promise<void> | void): Promise<void> {
    try {
      await work();
    } catch (error) {
      if (error instanceof LogisticsError) {
        throw asLogisticsHttpError(error);
      }
      throw error;
    }
  }
}
