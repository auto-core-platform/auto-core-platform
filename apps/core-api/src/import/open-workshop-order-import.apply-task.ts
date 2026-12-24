import { WorkshopTaskStatus, type Prisma } from '@prisma/client';
import { assertSplitInvoicingAllowedFor } from '../workshop/workshop-cost-bearer.helpers.js';
import { resolveDefaultTaskScheduledDate } from '../workshop/workshop-task.helpers.js';
import { ApplyRowStaleError } from './import-apply.errors.js';
import { loadImportedOrders } from './open-workshop-order-import.parents.js';
import { assertPayersUnchanged } from './open-workshop-order-import.payer.js';
import {
  recordCreated,
  type OpenOrderApplyContext,
} from './open-workshop-order-import.record.js';
import type { OpenOrderTaskRow } from './open-workshop-order-import.types.js';

/** Complaint and work instruction of the old order, where the mechanic reads them in ACP. */
export function taskNotes(payload: OpenOrderTaskRow): string | null {
  const notes = [
    payload.complaint_text && `Beanstandung: ${payload.complaint_text}`,
    payload.work_instruction && `Arbeitsanweisung: ${payload.work_instruction}`,
  ].filter(Boolean);
  return notes.length > 0 ? notes.join('\n') : null;
}

export async function applyOpenOrderTask(
  tx: Prisma.TransactionClient,
  ctx: OpenOrderApplyContext,
  rowNo: number,
  payload: OpenOrderTaskRow,
): Promise<void> {
  const { tenantId, job } = ctx;
  const parents = await loadImportedOrders(
    tx,
    { tenantId, sourceSystem: job.source_system },
    [payload.order_external_id],
  );
  const parent = parents.get(payload.order_external_id);
  if (!parent?.open) throw new ApplyRowStaleError();
  await assertSplitInvoicingAllowedFor(tx, tenantId, [payload.cost_bearer]);
  await assertPayersUnchanged(
    tx,
    { tenantId, sourceSystem: job.source_system },
    parent,
    [payload],
  );
  const order = await tx.workshopOrder.findFirstOrThrow({
    where: { tenant_id: tenantId, id: parent.id },
    select: {
      site_id: true,
      scheduled_start_at: true,
      tasks: { select: { id: true } },
    },
  });
  const task = await tx.workshopTask.create({
    data: {
      tenant_id: tenantId,
      workshop_order_id: parent.id,
      title: payload.title,
      status: WorkshopTaskStatus.NOT_STARTED,
      mechanic_notes: taskNotes(payload),
      cost_bearer: payload.cost_bearer,
      sequence: payload.task_no,
      scheduled_date: order.site_id
        ? await resolveDefaultTaskScheduledDate(
            tx,
            tenantId,
            order,
            order.site_id,
          )
        : undefined,
    },
  });
  await recordCreated(tx, ctx, [
    {
      rowNo,
      entity: 'WorkshopTask',
      id: task.id,
      // The payload already carries the prefixed key.
      mappingKeys: [payload.external_id],
      after: {
        workshop_order_id: parent.id,
        title: task.title,
        cost_bearer: task.cost_bearer,
      },
    },
  ]);
}
