import { CostBearer } from '@prisma/client';
import type { ImportRowIssue } from './import.types.js';
import {
  CanonicalCellReader,
  MONEY,
  QUANTITY,
} from './open-workshop-order-import.cells.js';
import {
  isDeductionRow,
  OPEN_ORDER_ISSUES,
  usesReservedKeyPrefix,
  type OpenOrderKind,
  type OpenOrderLineKind,
  type OpenOrderLineRow,
  type OpenOrderRow,
  type OpenOrderTaskRow,
} from './open-workshop-order-import.types.js';

const MAX_INT = 2_147_483_647;
const COST_BEARERS = Object.values(CostBearer);

/** Source states each kind may have. A quote is accepted with any of them. */
const STATUSES_BY_KIND: Record<OpenOrderKind, readonly string[]> = {
  ORDER: ['OPEN', 'IN_PROGRESS', 'COMPLETED_NOT_INVOICED'],
  SCHEDULED: ['PLANNED'],
  QUOTE: ['OPEN', 'PLANNED', 'IN_PROGRESS', 'COMPLETED_NOT_INVOICED'],
};

export type NormalizedRow<T> = { row: T | null; issues: ImportRowIssue[] };

type Cells = Record<string, string>;

function readExternalId(cells: CanonicalCellReader): string {
  const externalId = cells.required('external_id');
  if (usesReservedKeyPrefix(externalId)) {
    cells.reject(
      'external_id',
      'must not start with task:, line:, number: or replaced:; ACP uses these prefixes',
    );
  }
  return externalId;
}

function finish<T>(cells: CanonicalCellReader, row: T): NormalizedRow<T> {
  return { row: cells.issues.length > 0 ? null : row, issues: cells.issues };
}

function checkPlannedWindow(
  cells: CanonicalCellReader,
  row: OpenOrderRow,
): void {
  const { planned_start_at: start, planned_end_at: end } = row;
  if (start === null && (end !== null || row.kind === 'SCHEDULED')) {
    cells.reject(
      'planned_start_at',
      'is required for a SCHEDULED order and with planned_end_at',
    );
  }
  if (start !== null && end !== null && end <= start) {
    cells.reject('planned_end_at', 'must be after planned_start_at');
  }
}

export function normalizeOpenOrderRow(
  record: Cells,
  mapping: Cells,
  cutoverDate?: string,
): NormalizedRow<OpenOrderRow> {
  const cells = new CanonicalCellReader(record, mapping);
  const row: OpenOrderRow = {
    row_kind: 'ORDER',
    external_id: readExternalId(cells),
    original_order_no: cells.required('original_order_no'),
    original_order_date: cells.day('original_order_date'),
    kind: cells.oneOf('kind', ['ORDER', 'QUOTE', 'SCHEDULED']),
    source_status: cells.oneOf('source_status', STATUSES_BY_KIND.QUOTE),
    partially_invoiced: cells.flag('partially_invoiced'),
    site_code: cells.required('site_code'),
    // Checked with its own code once it is clear that the order is taken over.
    customer_external_id: cells.optional('customer_external_id') ?? '',
    bill_to_external_id: cells.optional('bill_to_external_id'),
    vehicle_external_id: cells.optional('vehicle_external_id') ?? '',
    vin_snapshot: cells.optional('vin_snapshot'),
    odometer: cells.optionalInteger('odometer', 0, MAX_INT),
    fuel_level: cells.optionalInteger('fuel_level', 0, 100),
    reported_issue: cells.optional('reported_issue'),
    planned_start_at: cells.optionalInstant('planned_start_at'),
    planned_end_at: cells.optionalInstant('planned_end_at'),
    expected_net_total: cells.decimal('expected_net_total', MONEY),
    purchase_order_no: cells.optional('purchase_order_no'),
    cost_centre: cells.optional('cost_centre'),
    driver_reference: cells.optional('driver_reference'),
  };
  cells.oneOf('currency', ['EUR']);
  cells.decimal('order_discount_net', MONEY);
  if (cells.issues.length === 0) {
    if (!STATUSES_BY_KIND[row.kind].includes(row.source_status)) {
      cells.reject('source_status', `does not fit kind ${row.kind}`);
    }
    if (cutoverDate && row.original_order_date > cutoverDate) {
      cells.reject('original_order_date', 'must not be after the cutover day');
    }
    checkPlannedWindow(cells, row);
  }
  return finish(cells, row);
}

export function normalizeOpenOrderTaskRow(
  record: Cells,
  mapping: Cells,
): NormalizedRow<OpenOrderTaskRow> {
  const cells = new CanonicalCellReader(record, mapping);
  const row: OpenOrderTaskRow = {
    row_kind: 'TASK',
    external_id: readExternalId(cells),
    order_external_id: cells.required('order_external_id'),
    task_no: cells.integer('task_no', 1, MAX_INT),
    title: cells.required('title'),
    complaint_text: cells.optional('complaint_text'),
    work_instruction: cells.optional('work_instruction'),
    cost_bearer: cells.oneOf('cost_bearer', COST_BEARERS),
    payer_customer_external_id: cells.optional('payer_customer_external_id'),
  };
  if (
    row.cost_bearer === CostBearer.INTERNAL &&
    row.payer_customer_external_id
  ) {
    cells.reject('payer_customer_external_id', 'must be blank for INTERNAL');
  }
  return finish(cells, row);
}

/** `{}` or an object of texts; its content is checked by the bundle rules, not stored on the line. */
function readPayerReferences(cells: CanonicalCellReader): boolean {
  const raw = cells.required('payer_metadata_json');
  if (raw === '') return false;
  try {
    const value: unknown = JSON.parse(raw);
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      return Object.keys(value).length > 0;
    }
  } catch {
    // Reported below, like any other value that is not an object.
  }
  cells.reject('payer_metadata_json', 'must be a JSON object like {}');
  return false;
}

const isZero = (value: string) => Number(value) === 0;

/** Values a narrative row must not carry, so a priced row is never read as text. */
function checkTextLine(cells: CanonicalCellReader, row: OpenOrderLineRow) {
  const amounts: Array<[string, string]> = [
    ['quantity', row.quantity],
    ['unit_price_net', row.unit_price_net],
    ['net_amount', row.net_amount],
    ['allocated_order_discount_net', row.allocated_order_discount_net],
  ];
  for (const [field, value] of amounts) {
    if (!isZero(value)) cells.reject(field, 'must be zero for a TEXT line');
  }
  if (row.payer_customer_external_id || row.allocation_group_external_id) {
    cells.reject('line_kind', 'TEXT must not have a payer or a split group');
  }
}

/** LABOR and PART name exactly their own reference, FEE and TEXT none. */
function checkReferences(cells: CanonicalCellReader, row: OpenOrderLineRow) {
  const references: Array<[string, string | null, OpenOrderLineKind]> = [
    ['labor_operation_external_id', row.labor_operation_external_id, 'LABOR'],
    ['part_external_id', row.part_external_id, 'PART'],
  ];
  for (const [field, value, kind] of references) {
    if ((value !== null) !== (row.line_kind === kind)) {
      cells.reject(field, `is required for ${kind} and blank for other lines`);
    }
  }
}

/** Labor is priced per hour in ACP, whatever unit the source shows. */
function checkLaborUnit(cells: CanonicalCellReader, row: OpenOrderLineRow) {
  if (row.line_kind === 'LABOR' && row.unit !== 'h') {
    cells.reject('unit', 'must be h for LABOR');
  }
}

function checkStock(cells: CanonicalCellReader, row: OpenOrderLineRow) {
  if (row.line_kind !== 'PART' && row.stock_state !== 'NOT_RESERVED') {
    cells.reject(
      'stock_state',
      'must be NOT_RESERVED unless the line is a part',
    );
  }
  if (row.issued_quantity === null) return;
  const issued = Number(row.issued_quantity);
  if (row.stock_state !== 'ISSUED_BEFORE_CUTOVER') {
    cells.reject('issued_quantity', 'needs stock_state ISSUED_BEFORE_CUTOVER');
  } else if (!(issued > 0 && issued <= Number(row.quantity))) {
    cells.reject('issued_quantity', 'must be above zero and at most quantity');
  }
}

function checkFinancialLine(
  cells: CanonicalCellReader,
  row: OpenOrderLineRow,
): void {
  const group = row.allocation_group_external_id;
  if (isZero(row.quantity)) {
    cells.reject('quantity', 'must be above zero');
  }
  if (row.vat_code === null) {
    cells.reject('vat_code', 'is required');
  }
  if (group === null && row.allocation_basis_points !== 10_000) {
    cells.reject('allocation_basis_points', 'must be 10000 without a group');
  }
  if (group !== null && row.allocation_basis_points === 0) {
    cells.reject('allocation_basis_points', 'must be above zero in a group');
  }
}

/** A deduction the customer gets: no discount, no split and no other payer's share. */
function isPlainDeduction(row: OpenOrderLineRow): boolean {
  return (
    isDeductionRow(row) &&
    Number(row.quantity) > 0 &&
    Number(row.net_amount) <= 0 &&
    isZero(row.discount_pct) &&
    isZero(row.allocated_order_discount_net) &&
    row.allocation_group_external_id === null &&
    row.customer_share_pct === null &&
    (row.cost_bearer ?? CostBearer.CUSTOMER) === CostBearer.CUSTOMER
  );
}

/** Other negative lines have no place on an ACP order, so they get their own code instead of a format error. */
function negativeIssue(row: OpenOrderLineRow): ImportRowIssue | null {
  const negative = [row.quantity, row.unit_price_net, row.net_amount].some(
    (value) => Number(value) < 0,
  );
  return negative && !isPlainDeduction(row)
    ? {
        code: OPEN_ORDER_ISSUES.LINE_NEGATIVE,
        message: 'Only a fee line the customer pays can be negative',
        field: 'net_amount',
      }
    : null;
}

function checkLine(cells: CanonicalCellReader, row: OpenOrderLineRow): void {
  const negative = negativeIssue(row);
  if (negative) {
    cells.issues.push(negative);
    return;
  }
  if (Number(row.allocated_order_discount_net) < 0) {
    cells.reject('allocated_order_discount_net', 'must not be negative');
  }
  checkReferences(cells, row);
  checkLaborUnit(cells, row);
  checkStock(cells, row);
  if (row.line_kind === 'TEXT') {
    checkTextLine(cells, row);
  } else {
    checkFinancialLine(cells, row);
  }
}

export function normalizeOpenOrderLineRow(
  record: Cells,
  mapping: Cells,
): NormalizedRow<OpenOrderLineRow> {
  const cells = new CanonicalCellReader(record, mapping);
  const row: OpenOrderLineRow = {
    row_kind: 'LINE',
    external_id: readExternalId(cells),
    task_external_id: cells.required('task_external_id'),
    line_no: cells.integer('line_no', 1, MAX_INT),
    line_kind: cells.oneOf('line_kind', ['LABOR', 'PART', 'FEE', 'TEXT']),
    labor_operation_external_id: cells.optional('labor_operation_external_id'),
    part_external_id: cells.optional('part_external_id'),
    description: cells.required('description'),
    quantity: cells.decimal('quantity', QUANTITY),
    unit: cells.required('unit'),
    unit_price_net: cells.decimal('unit_price_net', MONEY),
    discount_pct: cells.percent('discount_pct'),
    net_amount: cells.decimal('net_amount', MONEY),
    vat_code: cells.optional('vat_code'),
    cost_bearer: cells.optionalOneOf('cost_bearer', COST_BEARERS),
    payer_customer_external_id: cells.optional('payer_customer_external_id'),
    allocation_group_external_id: cells.optional(
      'allocation_group_external_id',
    ),
    allocation_basis_points: cells.integer(
      'allocation_basis_points',
      0,
      10_000,
    ),
    customer_share_pct: cells.optionalPercent('customer_share_pct'),
    stock_state: cells.oneOf('stock_state', [
      'NOT_RESERVED',
      'RESERVED_NOT_ISSUED',
      'ISSUED_BEFORE_CUTOVER',
    ]),
    issued_quantity: cells.optionalDecimal('issued_quantity', QUANTITY),
    external_service_reference: cells.optional('external_service_reference'),
    allocated_order_discount_net: cells.decimal(
      'allocated_order_discount_net',
      MONEY,
    ),
    has_payer_references: readPayerReferences(cells),
  };
  if (cells.issues.length === 0) {
    checkLine(cells, row);
  }
  return finish(cells, row);
}
