import { ImportRowAction, type Prisma } from '@prisma/client';
import { assertOrderLineSumWithinCapAfterAdd } from '../workshop/workshop-line-total-cap.js';
import type { ImportApplyRow } from './import-type-handler.js';
import {
  loadOrderLineContext,
  type OrderLineContext,
} from './open-workshop-order-import.apply-line-context.js';
import {
  buildLineWrite,
  issuedBeforeCutover,
  type LineWrite,
} from './open-workshop-order-import.apply-line.js';
import {
  LineFailure,
  refuseOrder,
  WriteBudget,
  type OrderRow,
} from './open-workshop-order-import.apply-refusal.js';
import {
  recordCreated,
  type CreatedRecord,
  type OpenOrderApplyContext,
} from './open-workshop-order-import.record.js';
import type { OpenOrderLinePayload } from './open-workshop-order-import.types.js';

const payloadOf = (row: OrderRow) =>
  row.normalized_json as unknown as OpenOrderLinePayload;

const linesOf = (writes: LineWrite[]) =>
  writes.flatMap(({ line }) => (line ? [line] : []));

function buildWrites(
  tenantId: string,
  rows: OrderRow[],
  context: OrderLineContext,
): LineWrite[] {
  return rows.map((row) => {
    try {
      return buildLineWrite(tenantId, payloadOf(row), context);
    } catch (error) {
      throw new LineFailure(row, error);
    }
  });
}

/** One update per task: the texts of the file join its notes, and an open editor notices the new lines. */
async function updateTasks(
  tx: Prisma.TransactionClient,
  tenantId: string,
  writes: LineWrite[],
  context: OrderLineContext,
): Promise<void> {
  for (const task of context.tasks.values()) {
    const own = writes.filter((write) => write.taskId === task.id);
    if (own.length === 0) continue;
    const texts = own.flatMap(({ line, payload }) =>
      line ? [] : [payload.description],
    );
    await tx.workshopTask.updateMany({
      where: { tenant_id: tenantId, id: task.id },
      data: {
        line_items_version: { increment: own.length - texts.length },
        ...(texts.length > 0
          ? {
              mechanic_notes: [task.mechanic_notes, ...texts]
                .filter(Boolean)
                .join('\n'),
            }
          : {}),
      },
    });
  }
}

function toCreated(
  rowNo: number,
  { line, payload, taskId, mappingKeys }: LineWrite,
): CreatedRecord {
  if (!line?.id) {
    return {
      rowNo,
      entity: 'WorkshopTask',
      id: taskId,
      mappingKeys,
      after: { mechanic_notes_added: payload.description },
    };
  }
  return {
    rowNo,
    entity: 'WorkshopTaskLineItem',
    id: line.id,
    mappingKeys,
    after: {
      workshop_task_id: taskId,
      type: line.type,
      item_no: line.item_no,
      quantity: payload.quantity,
      price_source: 'MANUAL',
      unit_price: payload.unit_price,
      issued_before_cutover: payload.issued,
    },
  };
}

async function writeLines(
  tx: Prisma.TransactionClient,
  ctx: OpenOrderApplyContext,
  orderId: string,
  rows: OrderRow[],
): Promise<void> {
  const { tenantId } = ctx;
  const budget = new WriteBudget();
  await budget.limitLockWait(tx);
  const context = await loadOrderLineContext(
    tx,
    ctx,
    orderId,
    rows.map(payloadOf),
  );
  const writes = buildWrites(tenantId, rows, context);
  const lines = linesOf(writes);
  await assertOrderLineSumWithinCapAfterAdd(tx, {
    tenantId,
    siteId: context.order.site_id,
    orderId,
    added: lines.map(({ quantity, unit_price }) => ({
      quantity: quantity as string,
      unit_price: unit_price as string,
    })),
  });
  budget.check();
  await tx.workshopTaskLineItem.createMany({ data: lines });
  await tx.partsReservation.createMany({
    data: writes.flatMap((write) => issuedBeforeCutover(tenantId, write)),
  });
  await updateTasks(tx, tenantId, writes, context);
  budget.check();
  await recordCreated(
    tx,
    ctx,
    writes.map((write, index) => toCreated(rows[index].row_no, write)),
  );
  budget.check();
}

/**
 * Writes all lines of one order in the transaction of its first row; the later rows then find their line written. When
 * one of them cannot be written, nothing of the order is, and all its rows are refused in one step: that row with its
 * own error, the others name it.
 */
export async function applyLinesOfOrder(
  tx: Prisma.TransactionClient,
  ctx: OpenOrderApplyContext,
  row: ImportApplyRow,
  orderId: string,
): Promise<string[]> {
  const rows = await tx.importJobRow.findMany({
    where: {
      tenant_id: ctx.tenantId,
      import_job_id: ctx.job.id,
      normalized_json: { path: ['order_id'], equals: orderId },
    },
    select: {
      row_no: true,
      external_id: true,
      action: true,
      normalized_json: true,
    },
    orderBy: { row_no: 'asc' },
  });
  const created = rows.filter((line) => line.action === ImportRowAction.CREATE);
  try {
    // An earlier row of this job failed, so its order must stay empty even if the reason is gone by now.
    const failed = rows.find((line) => line.action === ImportRowAction.ERROR);
    if (failed) throw new LineFailure(failed, null);
    await writeLines(tx, ctx, orderId, created);
  } catch (error) {
    throw refuseOrder(error, row.row_no, created, ctx.isLastAttempt);
  }
  return created.map((line) => payloadOf(line).external_id);
}
