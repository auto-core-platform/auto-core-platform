import { ImportRowAction } from '@prisma/client';
import type { DryRunRowResult, ImportRowIssue } from './import.types.js';
import {
  OPEN_ORDER_ISSUES,
  OPEN_ORDER_MAX_ROWS,
} from './open-workshop-order-import.types.js';

/** Why a line is refused although it is fine itself: names the row of the same order that has to be corrected. */
export function siblingIssue(blocker: {
  row_no: number;
  external_id: string | null;
}): ImportRowIssue & { params: Record<string, string> } {
  const params = {
    row: String(blocker.row_no),
    line: blocker.external_id ?? '-',
  };
  return {
    code: OPEN_ORDER_ISSUES.SIBLING_REFUSED,
    message: `Row ${params.row} (${params.line}) of the same order is refused, so none of its lines is taken over`,
    params,
  };
}

/** Not imported yet and not left out on purpose: written by this row or merged into another one of this file. */
const isTakenOver = (row: DryRunRowResult) =>
  row.action === ImportRowAction.CREATE ||
  (row.action === ImportRowAction.SKIP &&
    row.entity_id === null &&
    row.normalized?.excluded !== true);

/** Orders with more rows than one transaction may write, with that number. */
function oversizedOrders(orderIds: Array<string | undefined>) {
  const counts = new Map<string, number>();
  for (const id of orderIds) {
    if (id) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return new Map([...counts].filter(([, rows]) => rows > OPEN_ORDER_MAX_ROWS));
}

function tooManyLinesIssue(rows: number): ImportRowIssue {
  const params = { lines: String(rows), max: String(OPEN_ORDER_MAX_ROWS) };
  return {
    code: OPEN_ORDER_ISSUES.TOO_MANY_LINES,
    message: `The order has ${params.lines} lines in the file; at most ${params.max} can be taken over`,
    params,
  };
}

/**
 * An order without one of its lines would be invoiced too low, so its lines are taken over together or not at all.
 * Every row keeps the id of its order: the rows of one order can be spread over several batches, and apply needs them
 * together as well.
 */
export function refuseIncompleteOrders(
  results: DryRunRowResult[],
  parents: Map<number, { taskExternalId: string; orderId?: string }>,
): DryRunRowResult[] {
  const orderIdOf = (row: DryRunRowResult) => parents.get(row.row_no)?.orderId;
  const blockers = new Map<string, DryRunRowResult>();
  for (const row of results) {
    const orderId = orderIdOf(row);
    if (orderId && row.action === ImportRowAction.ERROR) {
      blockers.set(orderId, blockers.get(orderId) ?? row);
    }
  }
  const oversized = oversizedOrders(
    results
      .filter((row) => isTakenOver(row) || row.action === ImportRowAction.ERROR)
      .map(orderIdOf),
  );
  const refusalOf = (orderId = ''): ImportRowIssue | null => {
    const rows = oversized.get(orderId);
    if (rows) return tooManyLinesIssue(rows);
    const blocker = blockers.get(orderId);
    return blocker ? siblingIssue(blocker) : null;
  };
  return results.map((row) => {
    const orderId = orderIdOf(row);
    const normalized = {
      row_kind: 'LINE',
      external_id: row.external_id,
      task_external_id: parents.get(row.row_no)?.taskExternalId,
      ...row.normalized,
      ...(orderId ? { order_id: orderId } : {}),
    };
    const refusal = isTakenOver(row) ? refusalOf(orderId) : null;
    return refusal
      ? {
          ...row,
          action: ImportRowAction.ERROR,
          errors: [refusal],
          normalized,
        }
      : { ...row, normalized };
  });
}
