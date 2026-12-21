/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

/**
 * Database read model used by the configurable logistics workspace table.
 *
 * The view intentionally keeps a run with no attached shipment. This gives a
 * manager one place to create or attach the first shipment without returning
 * to the separate runs table.
 */
const WORKSPACE_SELECT = `
  CREATE OR REPLACE VIEW public.logistics_work_items AS
  SELECT
    run.id::text || ':' || COALESCE(link.shipment_id::text, '0') AS id,
    run.run_number,
    vehicle.registration_number,
    departure_city.name AS departure_city_name,
    manager_list.names AS manager_names,
    declarant_list.names AS declarant_names,
    shipment.shipment_number,
    chinese_client.name AS chinese_client_name,
    company.name AS company_name,
    contract.name AS contract_name,
    shipment.status,
    shipment.invoice_number,
    shipment.invoice_value,
    shipment.customs_scheme,
    customs_warehouse.name AS customs_warehouse_name,
    shipment.customs_warehouse_storage_date,
    shipment.declaration_number,
    shipment.application_number,
    shipment.documents_in_badis,
    shipment.customs_payments_amount,
    shipment.eco_fee,
    shipment.ktc_amount,
    shipment.ntm_certificate_goods,
    shipment.ntm_skk_goods,
    shipment.ntm_kfk_goods,
    shipment.ntm_honest_sign_goods,
    shipment.ntm_export_declaration_required,
    shipment.ntm_honest_sign_sum,
    shipment.goods_count,
    shipment.entered_in_1c,
    shipment.sent_to_client,
    shipment.additional_check_response_deadline,
    shipment.actual_control,
    shipment.anosov_distributed,
    shipment.manager_comment,
    run.id AS run_id,
    shipment.id AS shipment_id,
    run.transport_type`;

const WORKSPACE_BEFORE_CLIENT_JOIN = `
  FROM transport_runs run
  INNER JOIN vehicles vehicle ON vehicle.id = run.vehicle_id
  LEFT JOIN transport_run_shipments link ON link.transport_run_id = run.id
  LEFT JOIN shipments shipment ON shipment.id = link.shipment_id
  LEFT JOIN departure_cities departure_city ON departure_city.id = run.departure_city_id
`;

const SINGLE_CLIENT_JOIN = `  LEFT JOIN chinese_clients chinese_client ON chinese_client.id = shipment.chinese_client_id`;
const MULTIPLE_CLIENT_JOIN = `  LEFT JOIN LATERAL (
    SELECT COALESCE(string_agg(client.name, ', ' ORDER BY client.name, client.id),
      (SELECT name FROM chinese_clients WHERE id = shipment.chinese_client_id)) AS name
    FROM shipment_chinese_clients membership
    INNER JOIN chinese_clients client ON client.id = membership.chinese_client_id
    WHERE membership.shipment_id = shipment.id
  ) chinese_client ON true`;

const WORKSPACE_AFTER_CLIENT_JOIN = `
  LEFT JOIN our_companies company ON company.id = shipment.company_id
  LEFT JOIN contracts contract ON contract.id = shipment.contract_id
  LEFT JOIN customs_warehouses customs_warehouse ON customs_warehouse.id = shipment.customs_warehouse_id
  LEFT JOIN LATERAL (
    SELECT string_agg(
      DISTINCT COALESCE(NULLIF(manager.nickname, ''), manager.username),
      ', ' ORDER BY COALESCE(NULLIF(manager.nickname, ''), manager.username)
    ) AS names
    FROM transport_run_managers manager_link
    INNER JOIN users manager ON manager.id = manager_link.user_id
    WHERE manager_link.transport_run_id = run.id
  ) manager_list ON true
  LEFT JOIN LATERAL (
    SELECT string_agg(
      DISTINCT COALESCE(NULLIF(declarant.nickname, ''), declarant.username),
      ', ' ORDER BY COALESCE(NULLIF(declarant.nickname, ''), declarant.username)
    ) AS names
    FROM transport_run_declarants declarant_link
    INNER JOIN users declarant ON declarant.id = declarant_link.user_id
    WHERE declarant_link.transport_run_id = run.id
  ) declarant_list ON true
`;

const WORKSPACE_FROM = `${WORKSPACE_BEFORE_CLIENT_JOIN}${SINGLE_CLIENT_JOIN}${WORKSPACE_AFTER_CLIENT_JOIN}`;

// Older migrations create the view before the second deadline column exists.
export const LOGISTICS_WORKSPACE_VIEW_SQL = `${WORKSPACE_SELECT}${WORKSPACE_FROM}`;
export const LOGISTICS_WORKSPACE_VIEW_WITH_60_DAY_DEADLINE_SQL = `${WORKSPACE_SELECT},
    shipment.additional_check_response_deadline_60_days${WORKSPACE_FROM}`;

export const LOGISTICS_WORKSPACE_VIEW_WITH_MULTIPLE_CLIENTS_SQL = `${WORKSPACE_SELECT},
    shipment.additional_check_response_deadline_60_days${WORKSPACE_BEFORE_CLIENT_JOIN}${MULTIPLE_CLIENT_JOIN}${WORKSPACE_AFTER_CLIENT_JOIN}`;

const WORKSPACE_SELECT_NEWEST_RUNS = `${WORKSPACE_SELECT},
    shipment.additional_check_response_deadline_60_days,
    run."createdAt" AS run_created_at`;
const WORKSPACE_FROM_MULTIPLE_CLIENTS = `${WORKSPACE_BEFORE_CLIENT_JOIN}${MULTIPLE_CLIENT_JOIN}${WORKSPACE_AFTER_CLIENT_JOIN}`;

export const LOGISTICS_WORKSPACE_VIEW_NEWEST_RUNS_SQL = `${WORKSPACE_SELECT_NEWEST_RUNS}${WORKSPACE_FROM_MULTIPLE_CLIENTS}`;
export const LOGISTICS_WORKSPACE_VIEW_WITH_SHIPMENT_CREATION_DATE_SQL = `${WORKSPACE_SELECT_NEWEST_RUNS},
    shipment."createdAt" AS shipment_created_at${WORKSPACE_FROM_MULTIPLE_CLIENTS}`;

const WORKSPACE_SELECT_WITH_COMMENTS = `${WORKSPACE_SELECT_NEWEST_RUNS},
    shipment."createdAt" AS shipment_created_at,
    shipment.declarant_comment`;

export const LOGISTICS_WORKSPACE_VIEW_WITH_COMMENTS_SQL = `${WORKSPACE_SELECT_WITH_COMMENTS}${WORKSPACE_FROM_MULTIPLE_CLIENTS}`;

export const WORKSPACE_PROCESS_CARD_JOIN_SQL = `
  LEFT JOIN logistics_trip_memberships membership ON membership.transport_run_id = run.id
  LEFT JOIN logistics_process_cards card ON card.trip_number = membership.trip_number AND card.shipment_id = link.shipment_id`;

const WORKSPACE_SELECT_WITH_CARD_NUMBERS = `${WORKSPACE_SELECT_WITH_COMMENTS},
    COALESCE(card.card_number, shipment.shipment_number) AS process_card_number`;

export const LOGISTICS_WORKSPACE_VIEW_WITH_CARD_NUMBERS_SQL = `${WORKSPACE_SELECT_WITH_CARD_NUMBERS}${WORKSPACE_FROM_MULTIPLE_CLIENTS}${WORKSPACE_PROCESS_CARD_JOIN_SQL}`;

export const LOGISTICS_WORKSPACE_VIEW_WITH_EMPLOYEES_SQL = `${WORKSPACE_SELECT_WITH_CARD_NUMBERS},
    COALESCE(NULLIF(primary_manager.nickname, ''), primary_manager.username)::text AS manager_name,
    COALESCE(NULLIF(primary_declarant.nickname, ''), primary_declarant.username)::text AS declarant_name
    ${WORKSPACE_FROM_MULTIPLE_CLIENTS}${WORKSPACE_PROCESS_CARD_JOIN_SQL}
    LEFT JOIN users primary_manager ON primary_manager.id = run.manager_id
    LEFT JOIN users primary_declarant ON primary_declarant.id = run.declarant_id`;
