import type { laborRateOf } from '../invoices/payer/third-party-payer.js';
import type { CostBearer, LegalEntityCountry } from '@prisma/client';

/** The three canonical files of one import type. */
export type OpenOrderFileKind = 'ORDER' | 'TASK' | 'LINE';

/** Most rows of one order in a lines file. They are written in one transaction. */
export const OPEN_ORDER_MAX_ROWS = 1_000;

/** The file is recognised by its parent column: a lines file names the task, a tasks file the order. */
export function openOrderFileKind(
  mapping: Record<string, string>,
): OpenOrderFileKind {
  if (mapping.task_external_id) return 'LINE';
  return mapping.order_external_id ? 'TASK' : 'ORDER';
}

/**
 * Orders, tasks and lines share one mapping namespace, because they are one import type. The order keeps its plain
 * external id; tasks and lines get a prefix. `number:` holds the number people know the order by, `replaced:` a line
 * of a cancelled order that was imported again.
 */
const KEY_PREFIXES = ['task:', 'line:', 'number:', 'replaced:'] as const;

export const taskMappingKey = (externalId: string) => `task:${externalId}`;
export const lineMappingKey = (externalId: string) => `line:${externalId}`;
export const REPLACED_PREFIX = 'replaced:';
export const replacedLineKey = (orderId: string, lineKey: string) =>
  `${REPLACED_PREFIX}${orderId}:${lineKey}`;
/** The external id of the line in a key of `replacedLineKey`; the order id has no colon. */
export const replacedLineOf = (key: string) =>
  key.slice(
    key.indexOf(':', REPLACED_PREFIX.length) + 1 + lineMappingKey('').length,
  );
const numberKeyPrefix = (externalId: string) => `number:${externalId}:`;
export const orderNumberMappingKey = (externalId: string, orderNo: string) =>
  `${numberKeyPrefix(externalId)}${orderNo}`;

export function usesReservedKeyPrefix(externalId: string): boolean {
  return KEY_PREFIXES.some((prefix) => externalId.startsWith(prefix));
}

/** Of the mappings of one order, the original order numbers people know it by. */
export function originalOrderNumbers<
  T extends { source_system: string; external_id: string },
>(mappings: readonly T[]): T[] {
  const orders = mappings.filter(
    (mapping) => !usesReservedKeyPrefix(mapping.external_id),
  );
  return orders.flatMap((order) => {
    const prefix = numberKeyPrefix(order.external_id);
    const number = mappings.find(
      (mapping) =>
        mapping.source_system === order.source_system &&
        mapping.external_id.startsWith(prefix),
    );
    return number
      ? [{ ...order, external_id: number.external_id.slice(prefix.length) }]
      : [];
  });
}

/** Row issue codes of the open order files. */
export const OPEN_ORDER_ISSUES = {
  PARTIALLY_INVOICED: 'IMPORT_ORDER_PARTIALLY_INVOICED',
  INVOICED_AFTER_IMPORT: 'IMPORT_ORDER_INVOICED_AFTER_IMPORT',
  CANCELLED_IN_ACP: 'IMPORT_ORDER_CANCELLED_IN_ACP',
  IMPORTED_AGAIN: 'IMPORT_ORDER_IMPORTED_AGAIN',
  CUSTOMER_MISSING: 'IMPORT_ORDER_CUSTOMER_MISSING',
  VEHICLE_MISSING: 'IMPORT_ORDER_VEHICLE_MISSING',
  QUOTE_SKIPPED: 'IMPORT_ORDER_QUOTE_SKIPPED',
  PARENT_EXCLUDED: 'IMPORT_ORDER_PARENT_EXCLUDED',
  PARENT_NOT_IMPORTED: 'IMPORT_ORDER_PARENT_NOT_IMPORTED',
  PARENT_REFUSED: 'IMPORT_ORDER_PARENT_REFUSED',
  SIBLING_REFUSED: 'IMPORT_ORDER_SIBLING_REFUSED',
  TOO_MANY_LINES: 'IMPORT_ORDER_TOO_MANY_LINES',
  WRITE_TIMEOUT: 'IMPORT_ORDER_WRITE_TIMEOUT',
  NOT_OPEN: 'IMPORT_ORDER_NOT_OPEN',
  NOT_UPDATED: 'IMPORT_ORDER_NOT_UPDATED',
  DELETED_IN_ACP: 'IMPORT_ORDER_DELETED_IN_ACP',
  VEHICLE_HAS_EMPTY_ORDER: 'IMPORT_ORDER_VEHICLE_HAS_EMPTY_ORDER',
  VIN_MISMATCH: 'IMPORT_ORDER_VIN_MISMATCH',
  SITE_UNKNOWN: 'IMPORT_ORDER_SITE_UNKNOWN',
  SECOND_ORDER: 'IMPORT_ORDER_SECOND_FOR_VEHICLE',
  INTAKE_VALUES_MISSING: 'IMPORT_ORDER_INTAKE_VALUES_MISSING',
  END_ESTIMATED: 'IMPORT_ORDER_END_ESTIMATED',
  DATES_DROPPED: 'IMPORT_ORDER_DATES_DROPPED',
  LINE_NEGATIVE: 'IMPORT_ORDER_LINE_NEGATIVE',
  LINE_NET_MISMATCH: 'IMPORT_ORDER_LINE_NET_MISMATCH',
  LINE_ROUNDING: 'IMPORT_ORDER_LINE_ROUNDING',
  LINE_ROUNDING_TOO_LARGE: 'IMPORT_ORDER_LINE_ROUNDING_TOO_LARGE',
  LINE_PAYER_RATE: 'IMPORT_ORDER_LINE_PAYER_RATE',
  LINE_TAX_CODE_UNKNOWN: 'IMPORT_ORDER_LINE_TAX_CODE_UNKNOWN',
  LINE_TAX_RATE_NOT_ALLOWED: 'IMPORT_ORDER_LINE_TAX_RATE_NOT_ALLOWED',
  LINE_ZERO_RATE: 'IMPORT_ORDER_LINE_ZERO_RATE',
  LINE_CORE_TAX: 'IMPORT_ORDER_LINE_CORE_TAX',
  LINE_FREE_TEXT: 'IMPORT_ORDER_LINE_FREE_TEXT',
  LINE_RESERVATION_DROPPED: 'IMPORT_ORDER_LINE_RESERVATION_DROPPED',
  LINE_UNIT_MISMATCH: 'IMPORT_ORDER_LINE_UNIT_MISMATCH',
  LINE_FRACTION_NOT_PICKABLE: 'IMPORT_ORDER_LINE_FRACTION_NOT_PICKABLE',
  LINE_ALREADY_RETURNED: 'IMPORT_ORDER_LINE_ALREADY_RETURNED',
  LINE_ISSUE_NOT_RETURNABLE: 'IMPORT_ORDER_LINE_ISSUE_NOT_RETURNABLE',
  LINE_REFERENCES_NOT_KEPT: 'IMPORT_ORDER_LINE_REFERENCES_NOT_KEPT',
  PAYER_MISMATCH: 'IMPORT_ORDER_PAYER_MISMATCH',
  PAYER_INFERRED: 'IMPORT_ORDER_PAYER_INFERRED',
  SPLIT_UNSUPPORTED: 'IMPORT_ORDER_SPLIT_UNSUPPORTED',
  SPLIT_MERGED: 'IMPORT_ORDER_SPLIT_MERGED',
  SPLIT_ROUNDING: 'IMPORT_ORDER_SPLIT_ROUNDING',
} as const;

export type OpenOrderKind = 'ORDER' | 'QUOTE' | 'SCHEDULED';

/** AUT-4378: a FEE line below zero is a deduction, the only negative line ACP takes. */
export function isDeductionRow(row: {
  line_kind: string;
  unit_price_net: string;
}): boolean {
  return row.line_kind === 'FEE' && Number(row.unit_price_net) < 0;
}

/** One checked open_orders.csv row. */
export type OpenOrderRow = {
  row_kind: 'ORDER';
  external_id: string;
  original_order_no: string;
  original_order_date: string;
  kind: OpenOrderKind;
  source_status: string;
  partially_invoiced: boolean;
  site_code: string;
  customer_external_id: string;
  bill_to_external_id: string | null;
  vehicle_external_id: string;
  vin_snapshot: string | null;
  odometer: number | null;
  fuel_level: number | null;
  reported_issue: string | null;
  planned_start_at: string | null;
  planned_end_at: string | null;
  expected_net_total: string;
  purchase_order_no: string | null;
  cost_centre: string | null;
  driver_reference: string | null;
};

/** What apply writes for an order. */
export type OpenOrderPayload = OpenOrderRow & {
  site_id: string;
  customer_id: string;
  bill_to_customer_id: string | null;
  vehicle_id: string;
  /** The odometer comes from the file, not from the vehicle record. */
  odometer_supplied: boolean;
  /** The cancelled ACP order this one is imported again for; its mappings move to the new order. */
  replaces_entity_id?: string;
  /** AUT-4395: open ACP orders of the vehicle the preview warned about; they do not stop the apply. */
  accepted_order_ids?: string[];
};

/** One checked open_order_tasks.csv row. */
export type OpenOrderTaskRow = {
  row_kind: 'TASK';
  external_id: string;
  order_external_id: string;
  task_no: number;
  title: string;
  complaint_text: string | null;
  work_instruction: string | null;
  cost_bearer: CostBearer;
  payer_customer_external_id: string | null;
};

export type OpenOrderLineKind = 'LABOR' | 'PART' | 'FEE' | 'TEXT';
export type OpenOrderStockState =
  'NOT_RESERVED' | 'RESERVED_NOT_ISSUED' | 'ISSUED_BEFORE_CUTOVER';

/** One checked open_order_lines.csv row. Amounts stay decimal strings. */
export type OpenOrderLineRow = {
  row_kind: 'LINE';
  external_id: string;
  task_external_id: string;
  line_no: number;
  line_kind: OpenOrderLineKind;
  labor_operation_external_id: string | null;
  part_external_id: string | null;
  description: string;
  quantity: string;
  unit: string;
  unit_price_net: string;
  discount_pct: string;
  net_amount: string;
  vat_code: string | null;
  cost_bearer: CostBearer | null;
  payer_customer_external_id: string | null;
  allocation_group_external_id: string | null;
  allocation_basis_points: number;
  customer_share_pct: string | null;
  stock_state: OpenOrderStockState;
  issued_quantity: string | null;
  external_service_reference: string | null;
  allocated_order_discount_net: string;
  has_payer_references: boolean;
};

/** What apply writes for a line. */
export type OpenOrderLinePayload = OpenOrderLineRow & {
  /** Place of the line within its task, by line_no. */
  position: number;
  /** Net price per unit after every discount, as the ACP line stores it. */
  unit_price: string;
  /** VAT rate from the tax code; null leaves it to ACP. */
  tax_rate: string | null;
  labor_operation_id: string | null;
  catalog_item_id: string | null;
  issued: string | null;
  /** Raw ids of all rows this line stands for (a goodwill split has two). */
  member_external_ids: string[];
  /** Payer the file names for each of these rows, compared with the settings again at apply. */
  payers: LinePayer[];
  /** ACP order; its lines are written together or not at all. Added to every row of a known order. */
  order_id?: string;
};

export type LinePayer = Pick<
  OpenOrderLineRow,
  'cost_bearer' | 'payer_customer_external_id'
>;

type LaborRateSource = Parameters<typeof laborRateOf>[0];

/** An imported order as its tasks and lines see it. */
export type ImportedOrder = {
  id: string;
  /** Not started yet, so tasks and lines may still be added by the import. */
  open: boolean;
  cancelled: boolean;
  /** Customer the CUSTOMER share is billed to. */
  payer_id: string | null;
  vehicle_brand_id: number | null;
  /** AUT-4587: company of the order's site; its payer settings count first. */
  legal_entity_id?: string | null;
  /** AUT-4587: the warranties running on the vehicle, with the price group of their customer. */
  warranty_providers?: Array<{
    customer_id: string;
    customer?: { labor_price_group: LaborRateSource } | null;
  }>;
  /** Country of the company the site belongs to; it decides which VAT rates exist. */
  tax_country: LegalEntityCountry | null;
};

/** An imported task as its lines see it. */
export type ImportedTask = {
  id: string;
  cost_bearer: CostBearer;
  order: ImportedOrder;
};
