/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { WORKSPACE_QUICK_EDIT_FIELDS } from '../../../shared/workspace';
import logisticsWorkItems from '../../collections/logisticsWorkItems';
import shipments from '../../collections/shipments';
import transportRuns from '../../collections/transportRuns';

const RUN_FIELDS: Record<string, string> = {
  run_created_at: 'createdAt',
  transport_type: 'transport_type',
  run_number: 'run_number',
  registration_number: 'registration_number_input',
  departure_city_name: 'departure_city',
  manager_name: 'manager',
  declarant_name: 'declarant',
  manager_names: 'managers',
  declarant_names: 'declarants',
};
const SHIPMENT_FIELDS: Record<string, string> = {
  shipment_created_at: 'createdAt',
  chinese_client_name: 'chinese_client',
  company_name: 'company',
  contract_name: 'contract_record',
  customs_warehouse_name: 'customs_warehouse',
};

export interface WorkspaceFieldSource {
  name: string;
  resource: 'transport_runs' | 'shipments';
  sourceField: string;
  edit?: { type: string; label: string; required: boolean; choices?: string[] };
  numeric: boolean;
  searchable: boolean;
}

export const LOGISTICS_WORKSPACE_FIELD_SOURCES: WorkspaceFieldSource[] = (logisticsWorkItems.fields || [])
  .filter((field) => field.name !== 'id' && !field.hidden)
  .map((field) => {
    const resource = RUN_FIELDS[field.name] ? 'transport_runs' : 'shipments';
    const sourceField = RUN_FIELDS[field.name] || SHIPMENT_FIELDS[field.name] || field.name;
    const source = (resource === 'transport_runs' ? transportRuns : shipments).fields?.find(
      (definition) => definition.name === sourceField,
    );
    const options = source?.uiSchema?.enum;
    return {
      name: field.name,
      resource,
      sourceField,
      edit:
        WORKSPACE_QUICK_EDIT_FIELDS.has(field.name) && source
          ? {
              type: field.type,
              label: String(field.uiSchema?.title || field.name),
              required: source.allowNull === false || source.uiSchema?.required === true,
              choices: Array.isArray(options) ? options.map((option) => String(option.value)) : undefined,
            }
          : undefined,
      numeric: field.type === 'integer' || field.type === 'double',
      searchable: ['string', 'text', 'integer', 'double'].includes(field.type),
    };
  });
