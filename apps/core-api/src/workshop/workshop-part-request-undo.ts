import { ConflictException, NotFoundException } from '@nestjs/common';
import {
  PartsReservationKind,
  Prisma,
  WorkshopLineItemType,
  WorkshopPartLineExecutionStatus,
} from '@prisma/client';
import type { AtpService } from '../inventory/atp.service.js';
import { isActiveSlice } from '../parts-requisition/parts-requisition.helpers.js';
import { findLineReservations } from '../parts-requisition/parts-requisition-lifecycle.queries.js';
import { lockRequisitionTask } from '../parts-requisition/parts-requisition-lifecycle.locking.js';
import { assertLinesNotBilled } from './workshop-billed-line.guard.js';
import { syncLinkedCoreLines } from './workshop-core-lines.js';
import { syncLineReservationQuantity } from './workshop-line-reservation.helpers.js';
import { writePartLineAudit } from './workshop-part-line-audit.js';
import { PICK_WRITE_ORDER_STATUSES } from './workshop-pick-window.js';
import { lockReservationRows } from './workshop-task.helpers.js';

export const WORKSHOP_PART_ASSIGNMENT_NOT_UNDOABLE =
  'WORKSHOP_PART_ASSIGNMENT_NOT_UNDOABLE';

const ASSIGN_SOURCE = 'workshop-part-request-assign';

/** The line columns the assignment overwrites; the undo puts them back. */
export const ASSIGNMENT_COLUMNS = {
  item_no: true,
  description: true,
  requested_text: true,
  part_execution_status: true,
  line_kind: true,
  pick_excluded: true,
  unit_price: true,
  line_discount_type: true,
  line_discount_value: true,
  price_source: true,
  price_group_code: true,
  price_rule_id: true,
  price_rule_name: true,
  priced_at: true,
} satisfies Prisma.WorkshopTaskLineItemSelect;

type AssignmentColumns = Prisma.WorkshopTaskLineItemGetPayload<{
  select: typeof ASSIGNMENT_COLUMNS;
}>;

type AssignmentRecord = {
  before: AssignmentColumns;
  after: { catalog_item_id: string; core_line_ids: string[] };
};

/** Ids of the core and deposit lines hanging on a part line. */
export async function linkedLineIds(
  tx: Prisma.TransactionClient,
  tenantId: string,
  lineItemId: string,
): Promise<string[]> {
  const lines = await tx.workshopTaskLineItem.findMany({
    where: { tenant_id: tenantId, linked_line_id: lineItemId },
    select: { id: true },
  });
  return lines.map((line) => line.id);
}

function jsonColumns(line: AssignmentColumns): Prisma.InputJsonObject {
  return Object.fromEntries(
    (Object.keys(ASSIGNMENT_COLUMNS) as (keyof AssignmentColumns)[]).map(
      (key) => {
        const value = line[key];
        if (value instanceof Prisma.Decimal) return [key, value.toString()];
        if (value instanceof Date) return [key, value.toISOString()];
        return [key, value ?? null];
      },
    ),
  );
}

/** Keeps what the line looked like before the article was linked, in the same transaction. */
export async function recordAssignment(
  tx: Prisma.TransactionClient,
  params: {
    tenantId: string;
    lineItemId: string;
    catalogItemId: string;
    before: AssignmentColumns;
    coreLineIdsBefore: string[];
  },
): Promise<void> {
  const { tenantId, lineItemId, before, coreLineIdsBefore } = params;
  const known = new Set(coreLineIdsBefore);
  const added = (await linkedLineIds(tx, tenantId, lineItemId)).filter(
    (id) => !known.has(id),
  );
  await writePartLineAudit(tx, {
    tenantId,
    lineId: lineItemId,
    label: before.description,
    source: ASSIGN_SOURCE,
    before: jsonColumns(before),
    after: {
      catalog_item_id: params.catalogItemId,
      core_line_ids: added,
    },
  });
}

function notUndoable(): ConflictException {
  return new ConflictException({
    code: WORKSHOP_PART_ASSIGNMENT_NOT_UNDOABLE,
    message:
      'The part was picked or ordered in the meantime; the assignment cannot be undone.',
  });
}

/** Picked, issued, received or ordered quantity cannot be taken back by an undo. */
function isInUse(
  slice: Awaited<ReturnType<typeof findLineReservations>>[number],
): boolean {
  if (
    new Prisma.Decimal(slice.quantity_staged).gt(0) ||
    new Prisma.Decimal(slice.quantity_consumed).gt(0)
  ) {
    return true;
  }
  return slice.kind !== PartsReservationKind.ON_HAND && isActiveSlice(slice);
}

/**
 * Takes back the latest article assignment of a part request (AUT-4110): the line shows the request again, the
 * reservation is released and the core lines the assignment added are removed. Returns the order id.
 */
export async function undoPartRequestAssignment(
  tx: Prisma.TransactionClient,
  atp: AtpService,
  params: { tenantId: string; siteId: string; lineItemId: string },
): Promise<string> {
  const { tenantId, siteId, lineItemId } = params;
  const found = await tx.workshopTaskLineItem.findFirst({
    where: {
      id: lineItemId,
      tenant_id: tenantId,
      type: WorkshopLineItemType.PART,
      workshop_task: { workshop_order: { site_id: siteId } },
    },
    select: { workshop_task_id: true },
  });
  if (!found) {
    throw new NotFoundException(`Part request ${lineItemId} was not found`);
  }
  await lockRequisitionTask(tx, tenantId, found.workshop_task_id);
  await assertLinesNotBilled(tx, tenantId, [lineItemId]);
  // Read again under the lock: picking may have started in between.
  const line = await tx.workshopTaskLineItem.findFirstOrThrow({
    where: { id: lineItemId, tenant_id: tenantId },
    select: {
      catalog_item_id: true,
      quantity: true,
      part_execution_status: true,
      workshop_task: {
        select: {
          workshop_order_id: true,
          workshop_order: { select: { status: true } },
        },
      },
    },
  });
  const audit = await tx.auditLog.findFirst({
    where: {
      tenant_id: tenantId,
      entity_type: 'WorkshopTaskLineItem',
      entity_id: lineItemId,
      source: ASSIGN_SOURCE,
    },
    orderBy: { occurred_at: 'desc' },
    select: { before: true, after: true },
  });
  const record = audit as unknown as AssignmentRecord | null;
  const orderStatus = line.workshop_task.workshop_order.status;
  if (
    !record ||
    line.catalog_item_id !== record.after.catalog_item_id ||
    line.part_execution_status !==
      WorkshopPartLineExecutionStatus.PENDING_PICK ||
    !PICK_WRITE_ORDER_STATUSES.includes(orderStatus)
  ) {
    throw notUndoable();
  }
  const reservations = await findLineReservations(tx, tenantId, lineItemId);
  if (reservations.some(isInUse)) {
    throw notUndoable();
  }
  await syncLineReservationQuantity(tx, atp, lockReservationRows, {
    tenantId,
    siteId,
    line: { id: lineItemId, ...line },
    newQuantity: new Prisma.Decimal(0),
  });
  await tx.workshopTaskLineItem.deleteMany({
    where: {
      tenant_id: tenantId,
      linked_line_id: lineItemId,
      id: { in: record.after.core_line_ids },
    },
  });
  const restored = await tx.workshopTaskLineItem.updateMany({
    where: {
      id: lineItemId,
      tenant_id: tenantId,
      catalog_item_id: record.after.catalog_item_id,
      part_execution_status: WorkshopPartLineExecutionStatus.PENDING_PICK,
    },
    data: { ...record.before, catalog_item_id: null },
  });
  if (restored.count !== 1) {
    throw notUndoable();
  }
  await syncLinkedCoreLines(tx, tenantId, found.workshop_task_id);
  await tx.workshopTask.updateMany({
    where: { id: found.workshop_task_id, tenant_id: tenantId },
    data: { line_items_version: { increment: 1 } },
  });
  await writePartLineAudit(tx, {
    tenantId,
    lineId: lineItemId,
    label: record.before.description,
    source: 'workshop-part-request-assign-undo',
    before: { catalog_item_id: record.after.catalog_item_id },
    after: { catalog_item_id: null },
  });
  return line.workshop_task.workshop_order_id;
}
