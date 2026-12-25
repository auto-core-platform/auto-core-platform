import { CostBearer } from '@prisma/client';
import { invalidIssue } from './canonical-csv-cell.util.js';
import type { ImportRowIssue } from './import.types.js';
import {
  OPEN_ORDER_ISSUES,
  type OpenOrderLineRow,
} from './open-workshop-order-import.types.js';

/** What all rows of one split line share, because they describe the same work or part. */
const SHARED_FIELDS = [
  'task_external_id',
  'line_kind',
  'labor_operation_external_id',
  'part_external_id',
  'quantity',
  'unit',
  'unit_price_net',
  'discount_pct',
  'allocated_order_discount_net',
  'vat_code',
  'stock_state',
  'issued_quantity',
] as const satisfies readonly (keyof OpenOrderLineRow)[];

export type SplitMember = { row: OpenOrderLineRow; bearer: CostBearer };

/**
 * ACP splits a line by amount between the customer and goodwill only. Any other split has no place on an ACP line
 * and is refused as a whole, so no share is lost.
 */
export function splitIssue(members: SplitMember[]): ImportRowIssue | null {
  const [first] = members;
  const consistent = members.every(({ row }) =>
    SHARED_FIELDS.every((field) => row[field] === first.row[field]),
  );
  const points = members.reduce(
    (sum, { row }) => sum + row.allocation_basis_points,
    0,
  );
  const bearers = members.map(({ bearer }) => bearer).sort();
  const supported =
    bearers.length === 2 &&
    bearers[0] === CostBearer.CUSTOMER &&
    bearers[1] === CostBearer.GOODWILL;
  if (consistent && points === 10_000 && supported) return null;
  return {
    code: OPEN_ORDER_ISSUES.SPLIT_UNSUPPORTED,
    message:
      'Only one customer and one goodwill share of the same line, 10000 basis points together, can be taken over',
    field: 'allocation_group_external_id',
  };
}

/**
 * The share column only repeats what the basis points say: a line outside a split has one payer. Another value would
 * bill the customer an amount the file does not show.
 */
export function shareIssue(
  { row }: SplitMember,
  members: SplitMember[],
): ImportRowIssue | null {
  if (row.customer_share_pct === null) return null;
  const customerPoints = members
    .filter((member) => member.bearer === CostBearer.CUSTOMER)
    .reduce((sum, member) => sum + member.row.allocation_basis_points, 0);
  if (Math.round(Number(row.customer_share_pct) * 100) === customerPoints) {
    return null;
  }
  return invalidIssue(
    'customer_share_pct',
    'customer_share_pct must match the basis points of the customer row',
  );
}

/** Cost bearer and customer share of the one ACP line the rows become. */
export function mergedShare(members: SplitMember[]): {
  cost_bearer: CostBearer | null;
  customer_share_pct: string | null;
} {
  if (members.length === 1) {
    return {
      cost_bearer: members[0].row.cost_bearer,
      customer_share_pct: null,
    };
  }
  const customer = members.find(({ bearer }) => bearer === CostBearer.CUSTOMER);
  const points = customer?.row.allocation_basis_points ?? 0;
  return {
    cost_bearer: CostBearer.GOODWILL,
    customer_share_pct: (points / 100).toFixed(2),
  };
}
