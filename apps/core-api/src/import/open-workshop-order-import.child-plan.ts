import type {
  DryRunRowResult,
  ImportJobOptions,
  ImportRowIssue,
} from './import.types.js';
import { errorRow } from './canonical-csv-cell.util.js';
import type { ParentState } from './open-workshop-order-import.parents.js';
import {
  OPEN_ORDER_ISSUES,
  type ImportedOrder,
} from './open-workshop-order-import.types.js';
import {
  existingRow,
  skipRow,
} from './open-workshop-order-import.order-plan.js';

type ParentLookup<T> = {
  field: 'order_external_id' | 'task_external_id';
  parent: T | undefined;
  /** What the last upload that names the missing parent did with it. */
  earlier: ParentState | undefined;
};

/** Refuses a checked row but keeps its values, so a batched dry run still plans related rows together. */
export function refusedRow(
  rowNo: number,
  row: { external_id: string },
  errors: ImportRowIssue[],
  warnings: ImportRowIssue[] = [],
): DryRunRowResult {
  return {
    ...errorRow(rowNo, row.external_id, errors, warnings),
    normalized: { ...row },
  };
}

/** A task or line that was imported before. One that was deleted in ACP since stays deleted, but the preview says so. */
export function existingChildRow(
  rowNo: number,
  row: { external_id: string },
  entityId: string,
  ctx: { options: ImportJobOptions; deletedIds: Set<string> },
): DryRunRowResult {
  const result = existingRow(rowNo, row, entityId, ctx.options);
  if (ctx.deletedIds.has(entityId)) {
    result.warnings.push({
      code: OPEN_ORDER_ISSUES.DELETED_IN_ACP,
      message: 'It was imported before and deleted in ACP; it stays deleted',
    });
  }
  return result;
}

/**
 * The result of a task or line whose parent cannot take it: left out with an order that was left out on purpose,
 * refused when the parent is missing or work on the order has begun. Otherwise the parent itself.
 */
export function resolveOpenParent<T extends { order: ImportedOrder }>(
  rowNo: number,
  row: { external_id: string },
  lookup: ParentLookup<T>,
): { parent: T } | { result: DryRunRowResult } {
  return lookup.parent?.order.open
    ? { parent: lookup.parent }
    : { result: planWithoutOpenParent(rowNo, row, lookup) };
}

function planWithoutOpenParent(
  rowNo: number,
  row: { external_id: string },
  { field, parent, earlier }: ParentLookup<{ order: ImportedOrder }>,
): DryRunRowResult {
  if (parent) {
    return refusedRow(rowNo, row, [
      parent.order.cancelled
        ? {
            code: OPEN_ORDER_ISSUES.CANCELLED_IN_ACP,
            message: 'The imported order was cancelled in ACP',
            field,
            params: {},
          }
        : {
            code: OPEN_ORDER_ISSUES.NOT_OPEN,
            message: 'Work on the order has begun in ACP; add it there',
            field,
          },
    ]);
  }
  if (earlier === 'REFUSED') {
    return refusedRow(rowNo, row, [
      {
        code: OPEN_ORDER_ISSUES.PARENT_REFUSED,
        message: 'The order or task of this row was refused; correct it first',
        field,
      },
    ]);
  }
  if (earlier === 'EXCLUDED') {
    const reason = {
      code: OPEN_ORDER_ISSUES.PARENT_EXCLUDED,
      message: 'The order was left out, so this row is left out too',
      field,
    };
    return skipRow(rowNo, row, [reason], { excluded: true });
  }
  return refusedRow(rowNo, row, [
    {
      code: OPEN_ORDER_ISSUES.PARENT_NOT_IMPORTED,
      message: `${field} does not match an imported row`,
      field,
    },
  ]);
}
