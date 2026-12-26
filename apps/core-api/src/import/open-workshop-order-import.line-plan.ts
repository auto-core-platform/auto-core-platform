import { CostBearer, ImportRowAction, Prisma } from '@prisma/client';
import {
  duplicateExternalIdIssue,
  errorRow,
  invalidIssue,
} from './canonical-csv-cell.util.js';
import { isWholeNumberUnit } from '../inventory/stock-quantity-unit.js';
import { isFractionalUnit } from '../workshop/workshop-pick-units.js';
import { isSameImportUnit } from './import-german-values.js';
import type {
  DryRunRowResult,
  ImportJobOptions,
  ImportRowIssue,
} from './import.types.js';
import { billingWarnings } from './open-workshop-order-import.billing.js';
import {
  existingChildRow,
  refusedRow,
  resolveOpenParent,
} from './open-workshop-order-import.child-plan.js';
import { skipRow } from './open-workshop-order-import.order-plan.js';
import {
  checkPayer,
  checkSplitInvoicing,
  payerLaborRate,
  type PayerContext,
} from './open-workshop-order-import.payer.js';
import {
  discountedUnitPrice,
  netIssue,
  roundingIssue,
} from './open-workshop-order-import.price.js';
import type { NormalizedRow } from './open-workshop-order-import.rows.js';
import type { ParentState } from './open-workshop-order-import.parents.js';
import {
  mergedShare,
  shareIssue,
  splitIssue,
} from './open-workshop-order-import.split.js';
import { lineTax } from './open-workshop-order-import.tax.js';
import { refuseIncompleteOrders } from './open-workshop-order-import.whole-order.js';
import {
  isDeductionRow,
  lineMappingKey,
  OPEN_ORDER_ISSUES,
  type ImportedOrder,
  type ImportedTask,
  type OpenOrderLinePayload,
  type OpenOrderLineRow,
} from './open-workshop-order-import.types.js';

export type LinePlanContext = PayerContext & {
  options: ImportJobOptions;
  /** ACP id per imported line. */
  lineIds: Map<string, string>;
  /** ACP ids of imported lines, or of the task of a text, that were deleted since. */
  deletedIds: Set<string>;
  tasks: Map<string, ImportedTask>;
  /** What happened to tasks of the file that are not in ACP. */
  missingTasks: Map<string, ParentState>;
  /** ACP order id per task of the file, also for a task that was refused. */
  orderIds: Map<string, string>;
  laborOperationIds: Map<string, string>;
  parts: Map<string, { id: string; unit: string }>;
  /** Quantity per line that went back to stock before its order was cancelled and imported again. */
  returned: Map<string, Prisma.Decimal>;
};

export type LineFileRow = {
  rowNo: number;
  externalId: string | null;
  taskExternalId: string;
  normalized: NormalizedRow<OpenOrderLineRow>;
};

type Candidate = {
  rowNo: number;
  row: OpenOrderLineRow;
  bearer: CostBearer;
  order: ImportedOrder;
  taxRate: string | null;
  errors: ImportRowIssue[];
  warnings: ImportRowIssue[];
};

const issue = (
  code: string,
  message: string,
  field: string,
  params?: Record<string, string>,
): ImportRowIssue => ({ code, message, field, ...(params ? { params } : {}) });

/** Place of every row within its task by line_no; lines keep that order in ACP. */
function positionsInTask(rows: LineFileRow[]): Map<number, number> {
  const byTask = new Map<string, Array<{ rowNo: number; lineNo: number }>>();
  for (const { rowNo, normalized } of rows) {
    if (!normalized.row) continue;
    const { task_external_id: task, line_no: lineNo } = normalized.row;
    const lines = byTask.get(task) ?? [];
    lines.push({ rowNo, lineNo });
    byTask.set(task, lines);
  }
  return new Map(
    [...byTask.values()].flatMap((lines) =>
      lines
        .sort((a, b) => a.lineNo - b.lineNo || a.rowNo - b.rowNo)
        .map(({ rowNo }, index): [number, number] => [rowNo, index]),
    ),
  );
}

/** Quantity that left the shelf before the cutover. */
const issuedOf = (row: OpenOrderLineRow): string | null =>
  row.stock_state === 'ISSUED_BEFORE_CUTOVER'
    ? (row.issued_quantity ?? row.quantity)
    : null;

/** What still counts as issued, after what already went back to stock in ACP. */
function openIssue(
  row: OpenOrderLineRow,
  part: { unit: string },
  ctx: LinePlanContext,
): { issued: string | null; warnings: ImportRowIssue[] } {
  const quantity = new Prisma.Decimal(issuedOf(row) ?? 0);
  const returned = Prisma.Decimal.min(
    quantity,
    Prisma.Decimal.max(ctx.returned.get(row.external_id) ?? 0, 0),
  );
  const issued = quantity.minus(returned);
  const warnings: ImportRowIssue[] = [];
  if (returned.greaterThan(0)) {
    warnings.push(
      issue(
        OPEN_ORDER_ISSUES.LINE_ALREADY_RETURNED,
        `${returned.toString()} ${part.unit} already went back to stock in ACP and are not issued again`,
        'issued_quantity',
        { quantity: returned.toString(), unit: part.unit },
      ),
    );
  }
  if (!issued.isInteger() && isWholeNumberUnit(part.unit)) {
    warnings.push(
      issue(
        OPEN_ORDER_ISSUES.LINE_ISSUE_NOT_RETURNABLE,
        `${issued.toString()} ${part.unit} are issued; stock of this unit takes only whole numbers back, so the line can no longer be reduced or removed`,
        'issued_quantity',
        { quantity: issued.toString(), unit: part.unit },
      ),
    );
  }
  return { issued: issued.isZero() ? null : issued.toFixed(3), warnings };
}

function stockWarnings(
  row: OpenOrderLineRow,
  part: { unit: string } | undefined,
  issued: string | null,
): ImportRowIssue[] {
  const warnings: ImportRowIssue[] = [];
  if (row.stock_state === 'RESERVED_NOT_ISSUED') {
    warnings.push(
      issue(
        OPEN_ORDER_ISSUES.LINE_RESERVATION_DROPPED,
        'The old reservation is not taken over; reserve the part in ACP',
        'stock_state',
      ),
    );
  }
  // What was issued before the cutover is not picked in ACP any more.
  const toPick = new Prisma.Decimal(row.quantity).minus(issued ?? 0);
  if (part && !toPick.isInteger() && !isFractionalUnit(part.unit)) {
    warnings.push(
      issue(
        OPEN_ORDER_ISSUES.LINE_FRACTION_NOT_PICKABLE,
        `${toPick.toString()} ${part.unit} cannot be picked; only whole numbers can`,
        'quantity',
        { quantity: toPick.toString(), unit: part.unit },
      ),
    );
  }
  if (part && !isSameImportUnit(part.unit, row.unit)) {
    warnings.push(
      issue(
        OPEN_ORDER_ISSUES.LINE_UNIT_MISMATCH,
        `Unit ${row.unit} differs from unit ${part.unit} of the part`,
        'unit',
        { unit: row.unit, partUnit: part.unit },
      ),
    );
  }
  return warnings;
}

/** An unknown number keeps the line as a free line with its quantity and price. */
function freeLineWarnings(
  field: 'labor_operation_external_id' | 'part_external_id',
  number: string | null,
  known: boolean,
): ImportRowIssue[] {
  if (number === null || known) return [];
  return [
    issue(
      OPEN_ORDER_ISSUES.LINE_FREE_TEXT,
      `Number ${number} is unknown; taken over as a free line`,
      field,
      { number },
    ),
  ];
}

/** Catalog links of the line. */
function resolveCatalog(row: OpenOrderLineRow, ctx: LinePlanContext) {
  const { labor_operation_external_id: labor, part_external_id: partNo } = row;
  const laborId = ctx.laborOperationIds.get(labor ?? '');
  const part = ctx.parts.get(partNo ?? '');
  const stock = part
    ? openIssue(row, part, ctx)
    : { issued: null, warnings: [] };
  return {
    laborOperationId: laborId ?? null,
    catalogItemId: part?.id ?? null,
    issued: stock.issued,
    warnings: [
      ...freeLineWarnings(
        'labor_operation_external_id',
        labor,
        laborId !== undefined,
      ),
      ...freeLineWarnings('part_external_id', partNo, part !== undefined),
      ...stockWarnings(row, part, stock.issued),
      ...stock.warnings,
    ],
  };
}

/** Everything one row says on its own; the net amount needs the other rows of a split. */
function toCandidate(
  rowNo: number,
  row: OpenOrderLineRow,
  task: ImportedTask,
  ctx: LinePlanContext,
): Candidate {
  // A deduction is the customer's, whatever the task says.
  const bearer = isDeductionRow(row)
    ? CostBearer.CUSTOMER
    : (row.cost_bearer ?? task.cost_bearer);
  const base = { rowNo, row, bearer, order: task.order };
  if (row.line_kind === 'TEXT') {
    return { ...base, taxRate: null, errors: [], warnings: [] };
  }
  const tax = lineTax(row, bearer, task.order.tax_country, ctx.options);
  const payer = checkPayer(
    {
      bearer,
      payerExternalId: row.payer_customer_external_id,
      order: task.order,
      required: true,
    },
    ctx,
  );
  const references = row.has_payer_references
    ? [
        issue(
          OPEN_ORDER_ISSUES.LINE_REFERENCES_NOT_KEPT,
          'ACP lines hold no payer references; enter them on the order',
          'payer_metadata_json',
        ),
      ]
    : [];
  return {
    ...base,
    taxRate: tax.rate,
    errors: [
      ...checkSplitInvoicing(bearer, ctx),
      ...payer.errors,
      ...tax.errors,
    ],
    warnings: [...payer.warnings, ...references, ...tax.warnings],
  };
}

/** Unit price with the discounts in it, and what ACP bills differently because of it or of the payer. */
function priceOf(members: Candidate[], ctx: LinePlanContext) {
  const [{ row, order }] = members;
  if (row.line_kind === 'TEXT') return { unitPrice: '0.00', warnings: [] };
  const { unitPrice, warnings } = discountedUnitPrice(row);
  const bearer = members.length > 1 ? CostBearer.GOODWILL : members[0].bearer;
  const line = {
    type: row.line_kind,
    quantity: row.quantity,
    unit_price: unitPrice,
    customer_share_pct: mergedShare(members).customer_share_pct,
  };
  const rate = payerLaborRate(bearer, order, ctx);
  return {
    unitPrice,
    warnings: [...warnings, ...billingWarnings(line, members, rate)],
  };
}

function createRow(
  members: Candidate[],
  position: number,
  ctx: LinePlanContext,
): DryRunRowResult {
  const [{ rowNo, row, taxRate }] = members;
  const catalog = resolveCatalog(row, ctx);
  const price = priceOf(members, ctx);
  const share = mergedShare(members);
  const payload: OpenOrderLinePayload = {
    ...row,
    ...share,
    ...(isDeductionRow(row) ? { cost_bearer: CostBearer.CUSTOMER } : {}),
    external_id: lineMappingKey(row.external_id),
    position,
    unit_price: price.unitPrice,
    tax_rate: taxRate,
    labor_operation_id: catalog.laborOperationId,
    catalog_item_id: catalog.catalogItemId,
    issued: catalog.issued,
    member_external_ids: members.map((member) => member.row.external_id),
    payers: members.map((member) => ({
      cost_bearer: isDeductionRow(member.row)
        ? CostBearer.CUSTOMER
        : member.row.cost_bearer,
      payer_customer_external_id: member.row.payer_customer_external_id,
    })),
  };
  return {
    row_no: rowNo,
    external_id: row.external_id,
    action: ImportRowAction.CREATE,
    entity_id: null,
    errors: [],
    warnings: [...members[0].warnings, ...catalog.warnings, ...price.warnings],
    normalized: payload,
  };
}

/** Plans the rows of one original line: one ACP line, or the same refusal for every row of a split. */
function planMembers(
  members: Candidate[],
  position: number,
  ctx: LinePlanContext,
): DryRunRowResult[] {
  const isSplit = members[0].row.allocation_group_external_id !== null;
  const shared = isSplit ? splitIssue(members) : null;
  const rows = members.map(({ row }) => row);
  const errorsOf = (member: Candidate) => {
    if (shared) return [...member.errors, shared];
    if (member.row.line_kind === 'TEXT') return member.errors;
    const amounts =
      shareIssue(member, members) ??
      netIssue(member.row, rows) ??
      roundingIssue(member.row);
    return amounts ? [...member.errors, amounts] : member.errors;
  };
  const errors = members.map(errorsOf);
  if (errors.some((list) => list.length > 0)) {
    // A split is taken over whole or not at all, so a clean row points at its partner.
    const partner = issue(
      OPEN_ORDER_ISSUES.SPLIT_UNSUPPORTED,
      'Another row of this split has an error',
      'allocation_group_external_id',
    );
    return members.map(({ rowNo, row, warnings }, index) =>
      refusedRow(
        rowNo,
        row,
        errors[index].length > 0 ? errors[index] : [partner],
        warnings,
      ),
    );
  }
  const [leader, ...others] = members;
  return [
    createRow([leader, ...others], position, ctx),
    ...others.map(({ rowNo, row, warnings }) =>
      skipRow(rowNo, row, [
        issue(
          OPEN_ORDER_ISSUES.SPLIT_MERGED,
          `Taken over with line ${leader.row.external_id}`,
          'allocation_group_external_id',
          { line: leader.row.external_id },
        ),
        ...warnings,
      ]),
    ),
  ];
}

class LinePlanner {
  private readonly seenIds = new Map<string, number>();
  private readonly seenLineNos = new Set<string>();

  constructor(private readonly ctx: LinePlanContext) {}

  /** A final result for the row, or a candidate for a new line. */
  read(fileRow: LineFileRow): DryRunRowResult | Candidate {
    const { rowNo, externalId, normalized } = fileRow;
    const { row, issues } = normalized;
    if (!row) return errorRow(rowNo, externalId, issues);
    const duplicate = this.duplicateIssue(row, rowNo);
    if (duplicate) return refusedRow(rowNo, row, [duplicate]);
    const existing = this.ctx.lineIds.get(row.external_id);
    if (existing) return existingChildRow(rowNo, row, existing, this.ctx);
    const resolved = resolveOpenParent(rowNo, row, {
      field: 'task_external_id',
      parent: this.ctx.tasks.get(row.task_external_id),
      earlier: this.ctx.missingTasks.get(row.task_external_id),
    });
    return 'result' in resolved
      ? resolved.result
      : toCandidate(rowNo, row, resolved.parent, this.ctx);
  }

  private duplicateIssue(row: OpenOrderLineRow, rowNo: number) {
    const id = duplicateExternalIdIssue(this.seenIds, row.external_id, rowNo);
    if (id) return id;
    const key = `${row.task_external_id}\n${row.line_no}`;
    if (this.seenLineNos.has(key)) {
      return invalidIssue('line_no', 'line_no is used twice in this task');
    }
    this.seenLineNos.add(key);
    return null;
  }
}

/** Plans open_order_lines.csv rows. Rows of one split and of one order are planned together. */
export function planOpenOrderLineRows(
  rows: LineFileRow[],
  ctx: LinePlanContext,
): DryRunRowResult[] {
  const planner = new LinePlanner(ctx);
  const positions = positionsInTask(rows);
  const results: DryRunRowResult[] = [];
  const lines = new Map<string, Candidate[]>();
  for (const fileRow of rows) {
    const read = planner.read(fileRow);
    if ('row_no' in read) {
      results.push(read);
      continue;
    }
    const group = read.row.allocation_group_external_id;
    const key = group === null ? `row:${read.rowNo}` : `split:${group}`;
    lines.set(key, [...(lines.get(key) ?? []), read]);
  }
  for (const members of lines.values()) {
    const position = positions.get(members[0].rowNo) ?? 0;
    results.push(...planMembers(members, position, ctx));
  }
  return refuseIncompleteOrders(
    results.sort((a, b) => a.row_no - b.row_no),
    new Map(
      rows.map(({ rowNo, taskExternalId }) => [
        rowNo,
        { taskExternalId, orderId: ctx.orderIds.get(taskExternalId) },
      ]),
    ),
  );
}
