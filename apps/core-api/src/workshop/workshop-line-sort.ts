import { randomUUID } from 'node:crypto';
import { ConflictException, NotFoundException } from '@nestjs/common';
import {
  InvoiceStatus,
  Prisma,
  WorkshopPartLineExecutionStatus,
} from '@prisma/client';
import {
  sortedBillableLinesOfTask,
  sortTasksForInvoice,
} from '../invoices/invoice-creation.helpers.js';
import { INVOICE_ITEM_LINE_ORDER } from '../sales/helpers/document-line-order.js';
import { syncStandardFees } from '../standard-fee/standard-fee.sync.js';
import type { AtpService } from '../inventory/atp.service.js';
import { proposeCoreLines } from './workshop-core-lines.js';
import { guardBilledLines } from './workshop-billed-lines.js';
import { WORKSHOP_LINE_ITEM_ORDER } from './workshop-line-item-order.js';
import { partExecutionStatusForNewLine } from './workshop-line-item-type.helpers.js';
import { reserveNewPartLines } from './workshop-line-reservation.helpers.js';
import {
  assertOrderLineSumWithinCapAfterAdd,
  toCapAmounts,
} from './workshop-line-total-cap.js';
import { lockAllTasksOfOrder } from './workshop-order-tasks-lock.js';
import { assertOrderEditable } from './workshop-order.helpers.js';
import {
  findTaskAndAssertEditable,
  lockReservationRows,
} from './workshop-task.helpers.js';

export const WORKSHOP_SORT_STALE_CODE = 'WORKSHOP_SORT_STALE';
export const WORKSHOP_LINE_COPY_UNSUPPORTED_CODE =
  'WORKSHOP_LINE_COPY_UNSUPPORTED';

type OrderScope = { tenantId: string; siteId: string; orderId: string };
type TaskScope = OrderScope & { taskId: string };

function staleSort(): ConflictException {
  return new ConflictException({
    code: WORKSHOP_SORT_STALE_CODE,
    message: 'The tasks or lines changed meanwhile. Reload and try again.',
  });
}

/** The submitted ids must name each row once, and every row that is in `required`. */
function assertCoversRows(
  submitted: string[],
  known: string[],
  required: string[],
): void {
  const given = new Set(submitted);
  const rows = new Set(known);
  if (
    given.size !== submitted.length ||
    submitted.some((id) => !rows.has(id)) ||
    required.some((id) => !given.has(id))
  ) {
    throw staleSort();
  }
}

/** AUT-4061: stores the order of the tasks; invoice, estimate, worksheet and mechanic queue follow it. */
export async function reorderWorkshopTasks(
  tx: Prisma.TransactionClient,
  scope: OrderScope,
  taskIds: string[],
): Promise<void> {
  const { tenantId, siteId, orderId } = scope;
  const order = await tx.workshopOrder.findFirst({
    where: { id: orderId, tenant_id: tenantId, site_id: siteId },
    select: { status: true, purpose: true },
  });
  if (!order) {
    throw new NotFoundException(`Workshop order ${orderId} not found`);
  }
  assertOrderEditable(order);
  // The updates below follow the requested order, other writers lock the tasks by id.
  await lockAllTasksOfOrder(tx, scope);
  const tasks = await tx.workshopTask.findMany({
    where: { tenant_id: tenantId, workshop_order_id: orderId },
    select: { id: true },
  });
  const ids = tasks.map((task) => task.id);
  assertCoversRows(taskIds, ids, ids);
  for (const [index, id] of taskIds.entries()) {
    await tx.workshopTask.updateMany({
      where: { id, tenant_id: tenantId, workshop_order_id: orderId },
      data: { position: index, sequence: index + 1 },
    });
  }
  await resortDraftInvoiceItems(tx, scope);
}

async function writeLinePositions(
  tx: Prisma.TransactionClient,
  scope: TaskScope,
  lineIds: string[],
): Promise<void> {
  const { tenantId, taskId } = scope;
  for (const [index, id] of lineIds.entries()) {
    await tx.workshopTaskLineItem.updateMany({
      where: { id, tenant_id: tenantId, workshop_task_id: taskId },
      data: { position: index },
    });
  }
  // The stored worksheet PDF is keyed on the newest task change.
  await tx.workshopTask.updateMany({
    where: { id: taskId, tenant_id: tenantId },
    data: { updatedAt: new Date() },
  });
  await resortDraftInvoiceItems(tx, scope);
}

/** AUT-4061: stores the order of the lines of one task; cancelled lines may be left out and stay last. */
export async function reorderWorkshopTaskLines(
  tx: Prisma.TransactionClient,
  scope: TaskScope,
  lineIds: string[],
): Promise<void> {
  const { tenantId, taskId } = scope;
  await findTaskAndAssertEditable({ prisma: tx, ...scope });
  const lines = await tx.workshopTaskLineItem.findMany({
    where: { tenant_id: tenantId, workshop_task_id: taskId },
    orderBy: WORKSHOP_LINE_ITEM_ORDER,
    select: { id: true, part_execution_status: true },
  });
  const ids = lines.map((line) => line.id);
  assertCoversRows(
    lineIds,
    ids,
    lines
      .filter(
        (line) =>
          line.part_execution_status !==
          WorkshopPartLineExecutionStatus.CANCELLED,
      )
      .map((line) => line.id),
  );
  const submitted = new Set(lineIds);
  await writeLinePositions(tx, scope, [
    ...lineIds,
    ...ids.filter((id) => !submitted.has(id)),
  ]);
}

type DraftItem = {
  id: string;
  position: number;
  linked_line_id: string | null;
  workshop_task_line_item_id: string | null;
};

/**
 * The items of a draft in the order a new draft would have, within the positions the draft already uses.
 * A linked item without a workshop line (the DE Altteil VAT line) stays behind the item it belongs to;
 * other items without one (shop supplies) keep their place.
 */
function resortedPositions(
  items: readonly DraftItem[],
  rank: ReadonlyMap<string, number>,
): Array<{ id: string; position: number }> {
  const rankOf = (item: DraftItem) =>
    rank.get(item.workshop_task_line_item_id ?? '');
  const sourced = items
    .filter((item) => rankOf(item) !== undefined)
    .sort((a, b) => rankOf(a)! - rankOf(b)!);
  const moved = sourced.flatMap((item) => [
    item,
    ...items.filter(
      (other) =>
        other.linked_line_id === item.id && rankOf(other) === undefined,
    ),
  ]);
  const slots = moved.map((item) => item.position).sort((a, b) => a - b);
  return moved.flatMap((item, index) =>
    item.position === slots[index]
      ? []
      : [{ id: item.id, position: slots[index] }],
  );
}

/** A draft keeps its items; its workshop lines take the new order. */
async function resortDraftInvoiceItems(
  tx: Prisma.TransactionClient,
  { tenantId, orderId }: OrderScope,
): Promise<void> {
  const drafts = await tx.invoice.findMany({
    where: {
      tenant_id: tenantId,
      workshop_order_id: orderId,
      status: InvoiceStatus.DRAFT,
    },
    select: {
      items: {
        orderBy: [...INVOICE_ITEM_LINE_ORDER],
        select: {
          id: true,
          position: true,
          linked_line_id: true,
          workshop_task_line_item_id: true,
        },
      },
    },
  });
  if (drafts.length === 0) return;
  const tasks = await tx.workshopTask.findMany({
    where: { tenant_id: tenantId, workshop_order_id: orderId },
    select: {
      id: true,
      position: true,
      sequence: true,
      createdAt: true,
      line_items: {
        select: {
          id: true,
          position: true,
          createdAt: true,
          package_group_id: true,
          linked_line_id: true,
          part_execution_status: true,
        },
      },
    },
  });
  // The same functions as draft creation, so package lines stay together.
  const rank = new Map(
    sortTasksForInvoice(tasks)
      .flatMap(sortedBillableLinesOfTask)
      .map((line, index) => [line.id, index]),
  );
  for (const { items } of drafts) {
    for (const { id, position } of resortedPositions(items, rank)) {
      await tx.invoiceItem.updateMany({
        where: { id, tenant_id: tenantId },
        data: { position },
      });
    }
  }
}

/** Columns a copy does not take over: identity, place, links and the execution history of its source. */
const NOT_COPIED = [
  'id',
  'createdAt',
  'updatedAt',
  'item_no_search',
  'position',
  'linked_line_id',
  'line_kind',
  'package_group_id',
  'package_version_id',
  'catalog_hit_jti',
  'requested_text',
  'actual_hours',
  'stock_prep_cost',
  'deferred_part_reservation',
  'standard_fee_auto',
] as const;

/** The stored columns a copy takes over: the price terms, not the execution history. */
function copiedLineRecord(
  source: Prisma.WorkshopTaskLineItemGetPayload<object>,
): Prisma.WorkshopTaskLineItemUncheckedCreateInput & { id: string } {
  const terms: Partial<typeof source> = { ...source };
  for (const column of NOT_COPIED) delete terms[column];
  return {
    ...(terms as Omit<typeof source, (typeof NOT_COPIED)[number]>),
    id: randomUUID(),
    oem_numbers: source.oem_numbers ?? undefined,
    part_execution_status: partExecutionStatusForNewLine(
      source.type,
      source.catalog_item_id,
    ),
  };
}

/** Source, its core and deposit lines, the copy, then the copy's linked lines. */
function withCopyAfterSource(
  lines: ReadonlyArray<{ id: string; linked_line_id: string | null }>,
  sourceId: string,
  copyId: string,
): string[] {
  const block = (parentId: string) => [
    parentId,
    ...lines
      .filter((line) => line.linked_line_id === parentId)
      .map((line) => line.id),
  ];
  const source = block(sourceId);
  const copy = block(copyId);
  const moved = new Set([...source.slice(1), ...copy]);
  return lines
    .map((line) => line.id)
    .filter((id) => !moved.has(id))
    .flatMap((id) => (id === sourceId ? [...source, ...copy] : [id]));
}

/** AUT-4061: a second line with the same terms, placed after its source; stock is reserved anew. */
export async function copyWorkshopTaskLine(
  tx: Prisma.TransactionClient,
  atp: AtpService,
  scope: TaskScope,
  lineId: string,
): Promise<void> {
  const { tenantId, siteId, orderId, taskId } = scope;
  await findTaskAndAssertEditable({ prisma: tx, ...scope });
  const source = await tx.workshopTaskLineItem.findFirst({
    where: { id: lineId, tenant_id: tenantId, workshop_task_id: taskId },
  });
  if (!source) {
    throw new NotFoundException(`Line ${lineId} not found for this task`);
  }
  if (
    source.linked_line_id ||
    source.part_execution_status === WorkshopPartLineExecutionStatus.CANCELLED
  ) {
    throw new ConflictException({
      code: WORKSHOP_LINE_COPY_UNSUPPORTED_CODE,
      message: 'Core, deposit and cancelled lines cannot be copied.',
    });
  }
  const record = copiedLineRecord(source);
  await assertOrderLineSumWithinCapAfterAdd(tx, {
    tenantId,
    siteId,
    orderId,
    added: [toCapAmounts(record)],
  });
  await guardBilledLines(tx, tenantId, taskId, async () => {
    await tx.workshopTaskLineItem.create({ data: record });
    await proposeCoreLines(tx, {
      tenantId,
      lineIds: source.catalog_item_id ? [record.id] : [],
    });
  });
  await reserveNewPartLines(tx, atp, lockReservationRows, tenantId, siteId, [
    {
      id: record.id,
      type: record.type,
      catalog_item_id: record.catalog_item_id ?? null,
      quantity: source.quantity,
      part_execution_status: record.part_execution_status ?? null,
    },
  ]);
  const lines = await tx.workshopTaskLineItem.findMany({
    where: { tenant_id: tenantId, workshop_task_id: taskId },
    orderBy: WORKSHOP_LINE_ITEM_ORDER,
    select: { id: true, linked_line_id: true },
  });
  const ids = withCopyAfterSource(lines, lineId, record.id);
  await writeLinePositions(tx, scope, ids);
  await tx.workshopTask.updateMany({
    where: { id: taskId, tenant_id: tenantId },
    data: { line_items_version: { increment: 1 } },
  });
  await syncStandardFees(tx, { tenantId, siteId, orderId });
}
