import { ImportRowAction } from '@prisma/client';
import {
  duplicateExternalIdIssue,
  errorRow,
  invalidIssue,
} from './canonical-csv-cell.util.js';
import type { DryRunRowResult, ImportJobOptions } from './import.types.js';
import {
  existingChildRow,
  refusedRow,
  resolveOpenParent,
} from './open-workshop-order-import.child-plan.js';
import type { ParentState } from './open-workshop-order-import.parents.js';
import {
  checkPayer,
  checkSplitInvoicing,
  type PayerContext,
} from './open-workshop-order-import.payer.js';
import {
  taskMappingKey,
  type ImportedOrder,
  type OpenOrderTaskRow,
} from './open-workshop-order-import.types.js';

export type TaskPlanContext = PayerContext & {
  options: ImportJobOptions;
  taskIds: Map<string, string>;
  /** ACP ids of imported tasks that were deleted since. */
  deletedIds: Set<string>;
  /** Imported orders by external id. */
  orders: Map<string, ImportedOrder>;
  /** What happened to orders of the file that are not in ACP. */
  missingOrders: Map<string, ParentState>;
  seenExternalIds: Map<string, number>;
  /** Task numbers the file already used, per order. */
  seenTaskNos: Set<string>;
};

/** Plans one open_order_tasks.csv row against the imported orders. */
export function planOpenOrderTaskRow(
  rowNo: number,
  row: OpenOrderTaskRow,
  ctx: TaskPlanContext,
): DryRunRowResult {
  const duplicate = duplicateExternalIdIssue(
    ctx.seenExternalIds,
    row.external_id,
    rowNo,
  );
  if (duplicate) return errorRow(rowNo, row.external_id, [duplicate]);
  const numberKey = `${row.order_external_id}\n${row.task_no}`;
  if (ctx.seenTaskNos.has(numberKey)) {
    return refusedRow(rowNo, row, [
      invalidIssue('task_no', 'task_no is used twice in this order'),
    ]);
  }
  ctx.seenTaskNos.add(numberKey);

  const existing = ctx.taskIds.get(row.external_id);
  if (existing) return existingChildRow(rowNo, row, existing, ctx);
  const order = ctx.orders.get(row.order_external_id);
  const resolved = resolveOpenParent(rowNo, row, {
    field: 'order_external_id',
    parent: order && { order },
    earlier: ctx.missingOrders.get(row.order_external_id),
  });
  if ('result' in resolved) return resolved.result;

  const payer = checkPayer(
    {
      bearer: row.cost_bearer,
      payerExternalId: row.payer_customer_external_id,
      order: resolved.parent.order,
      required: false,
    },
    ctx,
  );
  const errors = [
    ...checkSplitInvoicing(row.cost_bearer, ctx),
    ...payer.errors,
  ];
  if (errors.length > 0) return refusedRow(rowNo, row, errors, payer.warnings);
  return {
    row_no: rowNo,
    external_id: row.external_id,
    action: ImportRowAction.CREATE,
    entity_id: null,
    errors: [],
    warnings: payer.warnings,
    normalized: { ...row, external_id: taskMappingKey(row.external_id) },
  };
}
