import { loadLineTaxContext } from '../invoices/line-tax-rate.js';
import {
  assertNoBoxAwaitsReturn,
  clearStoppedMarker,
} from './workshop-order-abort.reopen.js';
import type { DomainEventStoreService } from '../domain-event-store/domain-event-store.service.js';
import { createPickerlInspection } from './workshop-pickerl.helpers.js';
import { takeBackDeclinedTasks } from './workshop-declined-task.helpers.js';
import { completesWithoutAsking } from './workshop-completion-without-asking.js';
import { assertLinesNotBilled } from './workshop-billed-line.guard.js';
import { assertPickerlChecklistComplete } from './workshop-inspection-completion.gate.js';
import { appendWorkshopOrderStatusChangedDomainEvent } from './workshop-domain-event.helpers.js';
import {
  assertNoticeTaskTitleKept,
  completeNoticesForOrder,
} from '../vehicle/vehicle-notice-order-completion.js';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import {
  InvoiceStatus,
  Prisma,
  WorkshopLineItemType,
  WorkshopOrderStatus,
  WorkshopTaskStatus,
  CostBearer,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import type { LockRowsFn } from './workshop-pick-allocation.helpers.js';
import type { AtpService } from '../inventory/atp.service.js';
import { resolveWorkshopLineItemType } from './workshop-line-item-type.helpers.js';
import {
  reserveNewPartLines,
  syncLineReservationQuantity,
} from './workshop-line-reservation.helpers.js';
import {
  bindStatusUpdateMany,
  guardedStatusUpdate,
} from '../common/utils/status-transition.js';
import {
  assertTaskNotesNotStale,
  expectedTaskNotesWhere,
  type TaskNotesChange,
} from './workshop-task-notes-conflict.helpers.js';
import { carWithCustomerConflict } from './workshop-car-away.guard.js';
import {
  assertOrderEditable,
  deriveOrderStatus,
} from './workshop-order.helpers.js';
import { lockOrderForTaskCompletion } from './workshop-order-completion-lock.js';
import {
  assertEstimateApprovedOrAcknowledged,
  type EstimateGateActor,
} from './workshop-estimate-approval-gate.js';
import { requireSafetyDefectAnswer } from './workshop-safety-defect.js';
import type { SafetyDefectAnswerDto } from './dto/safety-defect.dto.js';
import { WORKSHOP_ESTIMATE_OPEN_ORDER_STATUSES } from './workshop-estimate.constants.js';
import { formatLocalDate, parseLocalDate } from './workshop-planner.time.js';
import {
  assertTaskPartsComplete,
  WORKSHOP_TASK_PARTS_INCOMPLETE,
} from '../parts-requisition/task-parts-conflict.js';
import { endRunningLaborForStatusChange } from './workshop-task-running-labor.js';
import { prepareTaskMechanicChange } from './workshop-task-mechanic.js';
import type { CreateWorkshopTaskDto } from './dto/create-workshop-task.dto.js';
import {
  assertSplitInvoicingAllowedFor,
  defaultTaskBearerFields,
  assertTaskPayerChange,
  assertWarrantyClaimBelongsToOrder,
  taskPayerFields,
} from './workshop-cost-bearer.helpers.js';
import { isSplitInvoicingEnabled } from '../invoices/invoice-split-creation.helpers.js';
import type { UpdateWorkshopTaskDto } from './dto/update-workshop-task.dto.js';
import type { ReplaceWorkshopTaskLineItemsDto } from './dto/replace-workshop-task-line-items.dto.js';
import {
  assertEmptyItemNoUnchanged,
  assertLineQuantityDemand,
  createNewTaskLineItems,
  markTouchedStandardFeeLines,
  findLineReservationHistory,
  assertSubmittedQuantitiesPositive,
  handleDeletedLineItems,
  repricedOrRemovedPartLineIds,
  incrementTaskLineItemsVersion,
  withoutCancelledLineItems,
  updateExistingTaskLineItems,
  validateSubmittedLineItemIds,
} from './workshop-task-line-items.helpers.js';
import { applyDeductionLines } from './workshop-deduction-line.js';
import {
  proposeCoreLines,
  syncLinkedCoreLines,
  withoutOrphanedCoreLines,
} from './workshop-core-lines.js';
import {
  markEditedLinesManual,
  priceNewTaskLines,
} from './workshop-line-pricing.js';
import { WORKSHOP_LINE_ITEM_ORDER } from './workshop-line-item-order.js';
import { guardBilledLines } from './workshop-billed-lines.js';
import { changePayerWithPrices } from './workshop-payer-prices.js';
import { assertRepairOrderAllowsWorkStart } from './workshop-repair-order.gate.js';

export * from './workshop-task-line-items.helpers.js';

export interface FindTaskAndAssertEditableParams {
  prisma: Prisma.TransactionClient | PrismaService;
  tenantId: string;
  orderId: string;
  taskId: string;
  siteId: string;
}

export async function findTaskAndAssertEditable(
  params: FindTaskAndAssertEditableParams,
) {
  const { prisma, tenantId, orderId, taskId, siteId } = params;
  const task = await prisma.workshopTask.findFirst({
    where: {
      id: taskId,
      tenant_id: tenantId,
      workshop_order_id: orderId,
      workshop_order: { site_id: siteId },
    },
    include: {
      workshop_order: {
        select: {
          status: true,
          purpose: true,
          mechanic_id: true,
          // AUT-4051: a draft is not a booked document and locks nothing.
          invoices: {
            where: {
              tenant_id: tenantId,
              status: { not: InvoiceStatus.DRAFT },
            },
            select: { id: true },
            take: 1,
          },
        },
      },
    },
  });

  if (!task) {
    throw new NotFoundException(`Task ${taskId} not found for this order`);
  }
  assertOrderEditable(task.workshop_order);

  return task;
}

export interface ValidateTaskForLineItemReplacementParams {
  prisma: Prisma.TransactionClient | PrismaService;
  tenantId: string;
  siteId: string;
  orderId: string;
  taskId: string;
}

export async function validateTaskForLineItemReplacement(
  params: ValidateTaskForLineItemReplacementParams,
) {
  return findTaskAndAssertEditable(params);
}

export function buildTaskUpdateFieldData(
  dto: UpdateWorkshopTaskDto,
): Prisma.WorkshopTaskUncheckedUpdateManyInput {
  const fieldData: Prisma.WorkshopTaskUncheckedUpdateManyInput = {};
  if (dto.title !== undefined) {
    fieldData.title = dto.title;
  }
  if (dto.mechanicNotes !== undefined) {
    fieldData.mechanic_notes = dto.mechanicNotes;
  }
  if (dto.isMandatory !== undefined) {
    fieldData.is_mandatory = dto.isMandatory;
  }
  if (dto.costBearer !== undefined) {
    fieldData.cost_bearer = dto.costBearer;
  }
  if (dto.warrantyClaimId !== undefined) {
    fieldData.warranty_claim_id = dto.warrantyClaimId;
  }
  if (dto.mechanicId !== undefined) {
    fieldData.mechanic_id = dto.mechanicId;
  }
  Object.assign(fieldData, taskPayerFields(dto));
  return fieldData;
}

export interface ExecuteTaskUpdateParams {
  tx: Prisma.TransactionClient;
  tenantId: string;
  orderId: string;
  taskId: string;
  currentStatus: WorkshopTaskStatus;
  dto: UpdateWorkshopTaskDto;
  siteId: string;
}

async function performGuardedTaskStatusUpdate(
  params: ExecuteTaskUpdateParams,
  nextStatus: WorkshopTaskStatus,
  fieldData: Prisma.WorkshopTaskUncheckedUpdateManyInput,
): Promise<void> {
  await guardedStatusUpdate(bindStatusUpdateMany(params.tx.workshopTask), {
    id: params.taskId,
    tenantId: params.tenantId,
    from: params.currentStatus,
    to: nextStatus,
    extraWhere: {
      workshop_order_id: params.orderId,
      workshop_order: { site_id: params.siteId },
      ...expectedTaskNotesWhere(notesChangeOf(params.dto)),
    },
    extraData: fieldData,
    conflictMessage: `Task ${params.taskId} status changed concurrently. Please refresh and try again.`,
  });
}

function notesChangeOf(dto: UpdateWorkshopTaskDto): TaskNotesChange {
  return { next: dto.mechanicNotes, expected: dto.expectedMechanicNotes };
}

/** A refused write caused by other notes answers with the notes code instead. */
async function assertNotesUnchanged(
  params: ExecuteTaskUpdateParams,
): Promise<void> {
  await assertTaskNotesNotStale(
    params.tx,
    {
      id: params.taskId,
      tenant_id: params.tenantId,
      workshop_order_id: params.orderId,
      workshop_order: { site_id: params.siteId },
    },
    notesChangeOf(params.dto),
  );
}

export async function executeTaskUpdate(params: ExecuteTaskUpdateParams) {
  const { tx, tenantId, orderId, taskId, currentStatus, dto, siteId } = params;
  const fieldData = buildTaskUpdateFieldData(dto);
  const nextStatus = dto.status;

  if (nextStatus !== undefined && nextStatus !== currentStatus) {
    try {
      await performGuardedTaskStatusUpdate(params, nextStatus, fieldData);
    } catch (error) {
      if (error instanceof ConflictException)
        await assertNotesUnchanged(params);
      throw error;
    }
    return;
  }

  if (Object.keys(fieldData).length === 0) {
    return;
  }

  const taskUpdate = await tx.workshopTask.updateMany({
    where: {
      id: taskId,
      tenant_id: tenantId,
      workshop_order_id: orderId,
      workshop_order: { site_id: siteId },
      ...expectedTaskNotesWhere(notesChangeOf(dto)),
    },
    data: fieldData,
  });

  if (taskUpdate.count === 0) {
    await assertNotesUnchanged(params);
    throw new NotFoundException(`Task ${taskId} not found for this order`);
  }
}

export interface RecalculateAndApplyOrderStatusParams {
  tx: Prisma.TransactionClient;
  tenantId: string;
  orderId: string;
  applyDerivedStatus: (
    tx: Prisma.TransactionClient,
    tenantId: string,
    orderId: string,
    nextOrderStatus: WorkshopOrderStatus,
  ) => Promise<boolean>;
  siteId: string;
  /** AUT-3202: only new work reopens a stopped order; a note, a deletion or a finished task does not. */
  addsWork: boolean;
}

export async function recalculateAndApplyOrderStatus(
  params: RecalculateAndApplyOrderStatusParams,
): Promise<boolean> {
  const { tx, tenantId, orderId, applyDerivedStatus, siteId } = params;
  const tasks = await tx.workshopTask.findMany({
    where: {
      workshop_order_id: orderId,
      tenant_id: tenantId,
      workshop_order: { site_id: siteId },
      // AUT-3886: declined work is no finished work.
      customer_declined_at: null,
    },
    select: { status: true },
  });

  const order = await tx.workshopOrder.findFirst({
    where: { id: orderId, tenant_id: tenantId, site_id: siteId },
    select: { status: true, aborted_at: true },
  });
  if (order?.aborted_at && !params.addsWork) return false;
  const nextOrderStatus = deriveOrderStatus(
    tasks.map((t) => t.status),
    order?.status,
  );
  return applyDerivedStatus(tx, tenantId, orderId, nextOrderStatus);
}

export interface ResolveOrderStatusConflictParams {
  tx: Prisma.TransactionClient;
  tenantId: string;
  orderId: string;
  nextOrderStatus: WorkshopOrderStatus;
  error: unknown;
  siteId: string;
}

export async function resolveOrderStatusConflict(
  params: ResolveOrderStatusConflictParams,
): Promise<boolean> {
  const { tx, tenantId, orderId, nextOrderStatus, error, siteId } = params;
  if (!(error instanceof ConflictException)) {
    throw error;
  }
  const latest = await tx.workshopOrder.findFirst({
    where: {
      id: orderId,
      tenant_id: tenantId,
      site_id: siteId,
    },
    select: { status: true },
  });
  if (!latest) {
    throw new NotFoundException(`Workshop order ${orderId} not found`);
  }
  if (latest.status === WorkshopOrderStatus.INVOICED) {
    return false;
  }
  if (latest.status === nextOrderStatus) {
    return true;
  }
  throw error;
}

export async function resolveDefaultTaskScheduledDate(
  tx: Prisma.TransactionClient,
  tenantId: string,
  order: {
    tasks: { id: string }[];
    scheduled_start_at: Date | null;
  },
  siteId: string,
): Promise<Date | undefined> {
  if (order.tasks.length > 0 || !order.scheduled_start_at) {
    return undefined;
  }

  const settings = await tx.site.findFirst({
    where: {
      tenant_id: tenantId,
      id: siteId,
      is_active: true,
    },
    select: { timezone: true },
  });
  const timeZone = settings?.timezone ?? 'Europe/Vienna';
  const localDate = formatLocalDate(order.scheduled_start_at, timeZone);
  const { year, month, day } = parseLocalDate(localDate);
  return new Date(Date.UTC(year, month - 1, day));
}

/** AUT-4825: the task comes from an accepted mechanic finding on `sourceTaskId`. */
export type TaskFromFinding = { sourceTaskId: string };

export interface ExecuteTaskCreationParams {
  tx: Prisma.TransactionClient;
  tenantId: string;
  siteId: string;
  orderId: string;
  dto: CreateWorkshopTaskDto;
  /** AUT-4590: the task comes from a recall or service campaign notice. */
  fromRecall?: boolean;
  fromFinding?: TaskFromFinding;
}

/** AUT-4590: the manufacturer normally pays; without split invoicing only the mark says so. */
async function recallTaskFields(
  tx: Prisma.TransactionClient,
  tenantId: string,
) {
  const split = await isSplitInvoicingEnabled(tx, tenantId);
  return {
    from_recall: true,
    ...(split ? { cost_bearer: CostBearer.WARRANTY } : {}),
  };
}

/** AUT-4825: refuses a closed order or source task. The mechanic and bay of the source task do the new work. */
function findingTaskFields(
  order: {
    status: WorkshopOrderStatus;
    tasks: {
      id: string;
      status: WorkshopTaskStatus;
      mechanic_id: string | null;
      bay_id: string | null;
    }[];
  },
  { sourceTaskId }: TaskFromFinding,
) {
  if (!WORKSHOP_ESTIMATE_OPEN_ORDER_STATUSES.includes(order.status)) {
    throw new ConflictException({
      code: 'WORKSHOP_FINDING_ORDER_CLOSED',
      message: 'The order takes no new work. The finding is still open.',
    });
  }
  const source = order.tasks.find((task) => task.id === sourceTaskId);
  if (!source || source.status === WorkshopTaskStatus.DONE) {
    throw new ConflictException({
      code: 'WORKSHOP_FINDING_TASK_CLOSED',
      message: 'The task is done or deleted. The finding is still open.',
    });
  }
  return { mechanic_id: source.mechanic_id, bay_id: source.bay_id };
}

export async function executeTaskCreation(params: ExecuteTaskCreationParams) {
  const { tx, tenantId, siteId, orderId, dto } = params;
  const order = await tx.workshopOrder.findFirst({
    where: { id: orderId, tenant_id: tenantId, site_id: siteId },
    include: {
      tasks: true,
      invoices: { select: { id: true }, take: 1 },
    },
  });

  if (!order) {
    throw new NotFoundException(`Workshop order ${orderId} not found`);
  }
  const findingFields = params.fromFinding
    ? findingTaskFields(order, params.fromFinding)
    : {};
  assertOrderEditable(order);

  const scheduledDate = await resolveDefaultTaskScheduledDate(
    tx,
    tenantId,
    order,
    siteId,
  );

  const task = await tx.workshopTask.create({
    data: {
      tenant_id: tenantId,
      workshop_order_id: orderId,
      title: dto.title,
      status: WorkshopTaskStatus.NOT_STARTED,
      sequence:
        order.tasks.reduce((max, t) => Math.max(max, t.sequence), 0) + 1,
      scheduled_date: scheduledDate,
      // The statutory §57a inspection is the customer's, whatever pays the repair.
      ...(dto.isPickerl
        ? { is_pickerl: true }
        : await defaultTaskBearerFields(
            tx,
            tenantId,
            order.default_cost_bearer,
          )),
      ...(params.fromRecall ? await recallTaskFields(tx, tenantId) : {}),
      ...findingFields,
    },
    include: {
      line_items: { orderBy: WORKSHOP_LINE_ITEM_ORDER },
    },
  });

  if (dto.isPickerl) {
    await createPickerlInspection(tx, { tenantId, orderId, taskId: task.id });
  }

  const allTaskStatuses = [
    ...order.tasks.filter((t) => !t.customer_declined_at).map((t) => t.status),
    task.status,
  ];
  const nextOrderStatus = deriveOrderStatus(allTaskStatuses, order.status);

  return { order, task, nextOrderStatus };
}

export async function assertTaskNotBlockedByParts(
  tx: Prisma.TransactionClient,
  tenantId: string,
  taskId: string,
): Promise<void> {
  await assertTaskPartsComplete(
    tx,
    tenantId,
    taskId,
    WORKSHOP_TASK_PARTS_INCOMPLETE,
    'Task cannot be completed while part work is incomplete.',
  );
}

export interface LockWorkshopRowsParams {
  tx: Prisma.TransactionClient;
  tableName:
    | 'workshop_orders'
    | 'workshop_tasks'
    | 'workshop_task_line_items'
    | 'parts_reservations'
    | 'inventory_stocks';
  tenantId: string;
  ids: readonly string[];
  /** For `workshop_tasks`: locks only tasks of an order at this site, and that order's row after all of them. */
  siteId?: string;
}

const WORKSHOP_LOCK_TABLES: ReadonlySet<string> = new Set([
  'workshop_orders',
  'workshop_tasks',
  'workshop_task_line_items',
  'parts_reservations',
  'inventory_stocks',
]);

export async function lockWorkshopRows(
  params: LockWorkshopRowsParams,
): Promise<void> {
  const { tx, tableName, tenantId, ids, siteId } = params;
  if (!WORKSHOP_LOCK_TABLES.has(tableName)) {
    throw new RangeError(
      `Disallowed workshop lock table: ${String(tableName)}`,
    );
  }
  const sortedIds = [...new Set(ids)].sort();
  if (sortedIds.length === 0) {
    return;
  }

  if (tableName === 'workshop_tasks' && siteId) {
    // The callers read the order status and the sibling tasks under the order lock. All tasks come first: a mechanic
    // action or billing that holds a later task goes on to lock the order row. `ARRAY(...)` is evaluated completely
    // before the first order row is read; a join or `IN (SELECT ...)` could lock the order between two tasks.
    // eslint-disable-next-line no-restricted-syntax -- line mutations share the global task/line/reservation lock order.
    await tx.$queryRaw`
      WITH locked_tasks AS MATERIALIZED (
        SELECT task.workshop_order_id
        FROM workshop_tasks AS task
        INNER JOIN workshop_orders AS task_order
          ON task_order.tenant_id = task.tenant_id
          AND task_order.id = task.workshop_order_id
        WHERE task.tenant_id = ${tenantId}
          AND task_order.site_id = ${siteId}
          AND task.id IN (${Prisma.join(sortedIds)})
        ORDER BY task.id
        FOR UPDATE OF task
      )
      SELECT order_row.id
      FROM workshop_orders AS order_row
      WHERE order_row.tenant_id = ${tenantId}
        AND order_row.id = ANY (ARRAY(SELECT workshop_order_id FROM locked_tasks))
      ORDER BY order_row.id
      FOR UPDATE
    `;
    return;
  }

  // eslint-disable-next-line no-restricted-syntax -- line mutations share the global task/line/reservation lock order.
  await tx.$queryRaw`
    SELECT id
    FROM ${Prisma.raw(tableName)}
    WHERE tenant_id = ${tenantId}
      AND id IN (${Prisma.join(sortedIds)})
    ORDER BY id
    FOR UPDATE
  `;
}

/** Row locker for stock reservations made while a line is created or edited (same lock order as line mutations). */
export const lockReservationRows: LockRowsFn = (tx, tableName, tenantId, ids) =>
  lockWorkshopRows({ tx, tableName, tenantId, ids });

export interface ExecuteTaskDeletionParams {
  tx: Prisma.TransactionClient;
  tenantId: string;
  siteId: string;
  orderId: string;
  taskId: string;
}

export async function executeTaskDeletion(params: ExecuteTaskDeletionParams) {
  const { tx, tenantId, siteId, orderId, taskId } = params;
  // Issuing locks the task rows first: wait for it, then read the invoice status.
  await lockWorkshopRows({
    tx,
    tableName: 'workshop_tasks',
    tenantId,
    ids: [taskId],
    siteId,
  });
  const task = await findTaskAndAssertEditable({
    prisma: tx,
    tenantId,
    orderId,
    taskId,
    siteId,
  });

  if (task.workshop_order.invoices.length > 0) {
    throw new BadRequestException({
      code: 'WORKSHOP_TASK_ORDER_INVOICED',
      message: 'Workshop order has an issued invoice; tasks cannot be deleted.',
    });
  }

  const reservationHistory =
    (await tx.partsReservation.findMany({
      where: {
        tenant_id: tenantId,
        workshop_task_line_item: { workshop_task_id: taskId },
      },
      select: {
        id: true,
        status: true,
        quantity_consumed: true,
        quantity_staged: true,
      },
    })) ?? [];
  if (reservationHistory.length > 0) {
    const hasConsumed = reservationHistory.some((r) =>
      new Prisma.Decimal(r.quantity_consumed).gt(0),
    );
    if (hasConsumed) {
      throw new ConflictException({
        code: 'WORKSHOP_TASK_HAS_CONSUMED_PARTS',
        message:
          'Task has consumed parts; undo the part issue before deleting the task.',
      });
    }
    const hasStagedOrActive = reservationHistory.some(
      (r) =>
        new Prisma.Decimal(r.quantity_staged).gt(0) ||
        r.status === 'OPEN' ||
        r.status === 'ORDERED' ||
        r.status === 'STAGED',
    );
    if (hasStagedOrActive) {
      throw new ConflictException({
        code: 'WORKSHOP_TASK_HAS_STAGED_PARTS',
        message:
          'Task has staged or reserved parts; return them to stock before deleting the task.',
      });
    }
    throw new ConflictException({
      code: 'WORKSHOP_TASK_HAS_PARTS_HISTORY',
      message:
        'Tasks with reservation or inventory activity cannot be hard-deleted.',
    });
  }

  // AUT-3204: the checklist goes with its task. The key's SET NULL would also null tenant_id and fail, and an
  // orphaned checklist would keep the order counting as an open §57a order.
  await tx.workshopInspection.deleteMany({
    where: {
      tenant_id: tenantId,
      workshop_task_id: taskId,
      workshop_order_id: orderId,
      workshop_order: { site_id: siteId },
    },
  });

  const deleteResult = await tx.workshopTask.deleteMany({
    where: {
      id: taskId,
      tenant_id: tenantId,
      // The order id lets the realtime event find the order's site after the row itself is gone (AUT-2705).
      workshop_order_id: orderId,
      workshop_order: { site_id: siteId },
    },
  });

  if (deleteResult.count === 0) {
    throw new NotFoundException(`Task ${taskId} not found for this order`);
  }
}

export interface ExecuteLineItemReplacementParams {
  tx: Prisma.TransactionClient;
  tenantId: string;
  siteId: string;
  taskId: string;
  dto: ReplaceWorkshopTaskLineItemsDto;
  releaseReservation: (
    reservationId: string,
    options: { returnLocationId?: string },
    client: Prisma.TransactionClient,
  ) => Promise<unknown>;
  /** Keeps the line's ON_HAND reservation in step with an edited quantity. */
  atp?: AtpService;
}

export async function executeLineItemReplacement(
  params: ExecuteLineItemReplacementParams,
) {
  const { tx, tenantId, siteId, taskId, releaseReservation, atp } = params;
  await lockWorkshopRows({
    tx,
    tableName: 'workshop_tasks',
    tenantId,
    ids: [taskId],
    siteId,
  });
  const validated = await validateSubmittedLineItemIds({
    tx,
    tenantId,
    siteId,
    taskId,
    dto: params.dto,
  });
  // Cancelled lines are history: a replace neither checks, reactivates nor deletes them.
  const { existingItems, submittedIds, dto } = withoutCancelledLineItems(
    validated.existingItems,
    validated.dto,
  );
  assertSubmittedQuantitiesPositive(dto);
  assertEmptyItemNoUnchanged(existingItems, dto);
  const items = await applyDeductionLines(
    tx,
    tenantId,
    existingItems,
    dto.items,
  );
  await lockWorkshopRows({
    tx,
    tableName: 'workshop_task_line_items',
    tenantId,
    ids: existingItems.map((item) => item.id),
    siteId,
  });
  const reservationHistory = await findLineReservationHistory(
    tx,
    tenantId,
    siteId,
    existingItems,
  );
  await lockWorkshopRows({
    tx,
    tableName: 'parts_reservations',
    tenantId,
    ids: reservationHistory.map((reservation) => reservation.id),
    siteId,
  });
  await assertLinesNotBilled(
    tx,
    tenantId,
    repricedOrRemovedPartLineIds(existingItems, dto.items),
  );
  assertLineQuantityDemand(existingItems, dto, reservationHistory);

  await incrementTaskLineItemsVersion({
    tx,
    tenantId,
    siteId,
    taskId,
    expectedLineItemsVersion: dto.expectedLineItemsVersion,
  });

  let createdLines: Awaited<ReturnType<typeof createNewTaskLineItems>> = [];
  await guardBilledLines(tx, tenantId, taskId, async () => {
    await handleDeletedLineItems(
      {
        tx,
        tenantId,
        siteId,
        taskId,
        returnLocationId: dto.returnLocationId,
        releaseReservation,
      },
      existingItems,
      submittedIds,
      reservationHistory,
    );
    await assertSplitInvoicingAllowedFor(
      tx,
      tenantId,
      items.map((item) => item.costBearer),
    );
    // Only a gross price needs a VAT rate: the net price is worked back from it.
    const tax = items.some((item) => item.grossUnitPrice != null)
      ? await loadLineTaxContext(tx, tenantId, siteId)
      : undefined;
    createdLines = await createNewTaskLineItems(
      tx,
      tenantId,
      taskId,
      await priceNewTaskLines(tx, { tenantId, siteId, taskId }, items),
      tax,
      siteId,
    );
    await markEditedLinesManual(tx, tenantId, existingItems, items);
    await markTouchedStandardFeeLines(tx, tenantId, existingItems, items);
    await updateExistingTaskLineItems(
      {
        tx,
        tenantId,
        siteId,
        taskId,
      },
      withoutOrphanedCoreLines(existingItems, submittedIds, items),
      new Map(existingItems.map((item) => [item.id, item.unit_price])),
      tax,
    );
    // AUT-644: exchange parts and batteries bring their deposit line; kept in step on edits.
    if (existingItems.some((item) => item.line_kind)) {
      await syncLinkedCoreLines(tx, tenantId, taskId);
    }
    await proposeCoreLines(tx, {
      tenantId,
      lineIds: createdLines
        .filter((line) => line.catalog_item_id)
        .map((line) => line.id),
    });
  });
  if (atp) {
    await reserveNewPartLines(
      tx,
      atp,
      lockReservationRows,
      tenantId,
      siteId,
      createdLines,
    );
    const existingById = new Map(existingItems.map((item) => [item.id, item]));
    for (const item of dto.items) {
      const existing = item.id ? existingById.get(item.id) : undefined;
      const newQuantity = new Prisma.Decimal(item.qty);
      if (
        !existing?.catalog_item_id ||
        resolveWorkshopLineItemType(item.type) !== WorkshopLineItemType.PART ||
        existing.quantity.eq(newQuantity)
      ) {
        continue;
      }
      await syncLineReservationQuantity(tx, atp, lockReservationRows, {
        tenantId,
        siteId,
        line: existing,
        newQuantity,
      });
    }
  }
}

export interface StockPrepCompletionContext {
  tx: Prisma.TransactionClient;
  tenantId: string;
  orderId: string;
  siteId: string;
  onStockPrepCompleted?: (
    tx: Prisma.TransactionClient,
    tenantId: string,
    orderId: string,
    siteId: string,
  ) => Promise<void>;
}

async function handleStockPrepCompletion(
  ctx: StockPrepCompletionContext,
): Promise<void> {
  if (ctx.onStockPrepCompleted) {
    await ctx.onStockPrepCompleted(
      ctx.tx,
      ctx.tenantId,
      ctx.orderId,
      ctx.siteId,
    );
  }
}

function shouldSkipOrderStatusTransition(
  orderStatus: WorkshopOrderStatus,
  nextOrderStatus: WorkshopOrderStatus,
): { skip: boolean; result: boolean } {
  if (
    orderStatus === WorkshopOrderStatus.INVOICED ||
    orderStatus === WorkshopOrderStatus.CANCELLED
  ) {
    return { skip: true, result: false };
  }
  if (orderStatus === nextOrderStatus) {
    return { skip: true, result: true };
  }
  // Derivation only yields SCHEDULED for an order that was SCHEDULED when read.
  // If the order moved on meanwhile (e.g. "Service starten"), never revert it.
  if (nextOrderStatus === WorkshopOrderStatus.SCHEDULED) {
    return { skip: true, result: false };
  }
  return { skip: false, result: false };
}

export async function executeApplyDerivedOrderStatus(params: {
  tx: Prisma.TransactionClient;
  tenantId: string;
  siteId: string;
  orderId: string;
  nextOrderStatus: WorkshopOrderStatus;
  domainEventStore: DomainEventStoreService;
  onStockPrepCompleted?: (
    tx: Prisma.TransactionClient,
    tenantId: string,
    orderId: string,
    siteId: string,
  ) => Promise<void>;
  onOrderCompleted?: (
    tx: Prisma.TransactionClient,
    tenantId: string,
    siteId: string,
    orderId: string,
  ) => Promise<void>;
}): Promise<boolean> {
  const {
    tx,
    tenantId,
    siteId,
    orderId,
    nextOrderStatus,
    domainEventStore,
    onStockPrepCompleted,
    onOrderCompleted,
  } = params;
  const order = await tx.workshopOrder.findFirst({
    where: { id: orderId, tenant_id: tenantId, site_id: siteId },
    select: {
      status: true,
      car_with_customer_since: true,
      aborted_at: true,
      abort_reason: true,
      abort_charge: true,
      staging_location_id: true,
    },
  });
  if (!order) {
    throw new NotFoundException(`Workshop order ${orderId} not found`);
  }
  const statusCheck = shouldSkipOrderStatusTransition(
    order.status,
    nextOrderStatus,
  );
  if (statusCheck.skip) {
    return statusCheck.result;
  }
  const completes = nextOrderStatus === WorkshopOrderStatus.COMPLETED;
  if (!completes) assertNoBoxAwaitsReturn(order);
  if (completes && order.car_with_customer_since) {
    throw carWithCustomerConflict();
  }

  try {
    await guardedStatusUpdate(bindStatusUpdateMany(tx.workshopOrder), {
      id: orderId,
      tenantId,
      // AUT-4621: a car leaving in parallel must beat the completion.
      extraWhere: {
        site_id: siteId,
        ...(completes ? { car_with_customer_since: null } : {}),
      },
      from: order.status,
      to: nextOrderStatus,
      conflictMessage:
        'Workshop order status changed concurrently. Please refresh and try again.',
    });
  } catch (error) {
    return resolveOrderStatusConflict({
      tx,
      tenantId,
      orderId,
      nextOrderStatus,
      error,
      siteId,
    });
  }

  // AUT-3202: a stopped order that takes work again is no longer stopped.
  if (order.aborted_at && !completes) {
    await clearStoppedMarker(tx, { tenantId, siteId, orderId }, order);
  }

  await appendWorkshopOrderStatusChangedDomainEvent(tx, domainEventStore, {
    tenantId,
    siteId,
    orderId,
    fromStatus: order.status,
    toStatus: nextOrderStatus,
  });

  if (nextOrderStatus === WorkshopOrderStatus.COMPLETED) {
    await handleStockPrepCompletion({
      tx,
      tenantId,
      orderId,
      siteId,
      onStockPrepCompleted,
    });
    if (onOrderCompleted) {
      await onOrderCompleted(tx, tenantId, siteId, orderId);
    }
    await completeNoticesForOrder(tx, tenantId, orderId);
  }
  return true;
}

export type ApplyDerivedOrderStatusParams = {
  tx: Prisma.TransactionClient;
  tenantId: string;
  siteId: string;
  orderId: string;
  nextOrderStatus: WorkshopOrderStatus;
  domainEventStore: DomainEventStoreService;
};

export function applyDerivedOrderStatusWithStockPrep(
  vehicleLedger: {
    completeStockPrep: (
      tx: Prisma.TransactionClient,
      tenantId: string,
      orderId: string,
      siteId: string,
    ) => Promise<void>;
  },
  params: ApplyDerivedOrderStatusParams,
  onOrderCompleted?: (
    tx: Prisma.TransactionClient,
    tenantId: string,
    siteId: string,
    orderId: string,
  ) => Promise<void>,
) {
  return executeApplyDerivedOrderStatus({
    ...params,
    onStockPrepCompleted: (tx, tenantId, orderId, siteId) =>
      vehicleLedger.completeStockPrep(tx, tenantId, orderId, siteId),
    onOrderCompleted,
  });
}

/**
 * Finishing the last open task completes the order: that needs an approved estimate (AUT-2023) and, with open
 * safety defects, an answer to "Kunde informiert?" (AUT-3197).
 */
async function assertCompletionGatesWhenLastTaskDone(
  tx: Prisma.TransactionClient,
  params: {
    tenantId: string;
    siteId: string;
    orderId: string;
    taskId: string;
    currentStatus: WorkshopTaskStatus;
    overrideReason?: string;
    safetyDefectAnswer?: SafetyDefectAnswerDto;
    actor?: EstimateGateActor;
  },
): Promise<void> {
  const { tenantId, orderId, taskId, currentStatus } = params;
  // AUT-3886: a done task is sent as done again to finish an order that is still open.
  if (currentStatus === WorkshopTaskStatus.DONE) {
    const order = await tx.workshopOrder.findFirst({
      where: { id: orderId, tenant_id: tenantId, site_id: params.siteId },
      select: { status: true },
    });
    if (order?.status !== WorkshopOrderStatus.IN_PROGRESS) return;
  }
  const others = await tx.workshopTask.findMany({
    where: {
      tenant_id: tenantId,
      workshop_order_id: orderId,
      id: { not: taskId },
    },
    select: { status: true },
  });
  if (others.some((other) => other.status !== WorkshopTaskStatus.DONE)) {
    return;
  }
  await assertEstimateApprovedOrAcknowledged(tx, {
    tenantId,
    orderId,
    overrideReason: params.overrideReason,
    actor: params.actor,
  });
  await requireSafetyDefectAnswer(tx, {
    tenantId,
    orderId,
    answer: params.safetyDefectAnswer,
    actorUserId: () => findActorUserId(tx, tenantId, params.actor?.userId),
  });
}

async function findActorUserId(
  tx: Prisma.TransactionClient,
  tenantId: string,
  firebaseUid: string | null | undefined,
): Promise<string | null> {
  if (!firebaseUid) return null;
  const user = await tx.user.findFirst({
    where: { firebaseUid, active_tenant_id: tenantId },
    select: { id: true },
  });
  return user?.id ?? null;
}

export async function executeTaskUpdateTransaction(params: {
  tx: Prisma.TransactionClient;
  tenantId: string;
  siteId: string;
  orderId: string;
  taskId: string;
  dto: UpdateWorkshopTaskDto;
  actor?: EstimateGateActor;
  applyDerivedStatus: (
    tx: Prisma.TransactionClient,
    tenantId: string,
    orderId: string,
    nextOrderStatus: WorkshopOrderStatus,
  ) => Promise<boolean>;
}) {
  const {
    tx,
    tenantId,
    siteId,
    orderId,
    taskId,
    dto,
    actor,
    applyDerivedStatus,
  } = params;
  await lockWorkshopRows({
    tx,
    tableName: 'workshop_tasks',
    tenantId,
    ids: [taskId],
    siteId,
  });
  const task = await findTaskAndAssertEditable({
    prisma: tx,
    tenantId,
    orderId,
    taskId,
    siteId,
  });
  // AUT-4909: a status change away from "not started" starts work.
  if (
    task.status === WorkshopTaskStatus.NOT_STARTED &&
    dto.status !== undefined &&
    dto.status !== WorkshopTaskStatus.NOT_STARTED
  ) {
    await assertRepairOrderAllowsWorkStart(tx, { tenantId, orderId });
  }

  if (dto.status === WorkshopTaskStatus.DONE) {
    await assertTaskNotBlockedByParts(tx, tenantId, taskId);
    if (task.status !== WorkshopTaskStatus.DONE) {
      await assertPickerlChecklistComplete(tx, tenantId, taskId);
      // The task lock above also holds the order row: a re-sent DONE must not wait for this lock.
      await lockOrderForTaskCompletion(tx, tenantId, orderId);
    }
    await assertCompletionGatesWhenLastTaskDone(tx, {
      tenantId,
      siteId,
      orderId,
      taskId,
      currentStatus: task.status,
      overrideReason: dto.estimateOverrideReason,
      safetyDefectAnswer: dto.safetyDefectAnswer,
      actor,
    });
  }
  await assertNoticeTaskTitleKept(tx, tenantId, orderId, task.title, dto.title);
  await assertSplitInvoicingAllowedFor(tx, tenantId, [dto.costBearer]);
  await assertTaskPayerChange(tx, tenantId, taskId, dto);
  await assertWarrantyClaimBelongsToOrder(
    tx,
    tenantId,
    orderId,
    dto.warrantyClaimId,
  );

  await endRunningLaborForStatusChange(tx, {
    tenantId,
    taskId,
    currentStatus: task.status,
    nextStatus: dto.status,
    endOpenLabor: dto.endOpenLabor,
  });
  await prepareTaskMechanicChange(tx, {
    tenantId,
    siteId,
    taskId,
    currentMechanicId: task.mechanic_id,
    orderMechanicId: task.workshop_order.mechanic_id,
    mechanicId: dto.mechanicId,
    endOpenLabor: dto.endOpenLabor,
  });
  const update = () =>
    executeTaskUpdate({
      tx,
      tenantId,
      orderId,
      taskId,
      currentStatus: task.status,
      dto,
      siteId,
    });
  const repriced = () =>
    changePayerWithPrices(
      tx,
      { tenantId, siteId, orderId, taskId },
      dto,
      update,
    );
  // Only cost bearer and payer can move lines onto or off an issued invoice, or reprice them.
  await (dto.costBearer === undefined && dto.payerCustomerId === undefined
    ? repriced()
    : guardBilledLines(tx, tenantId, taskId, repriced));
  if (dto.status !== undefined && dto.status !== WorkshopTaskStatus.DONE) {
    await takeBackDeclinedTasks(tx, { tenantId, orderId, taskIds: [taskId] });
  }

  await recalculateAndApplyOrderStatus({
    tx,
    tenantId,
    orderId,
    // A change to DONE has asked above; any other edit completes the order only if nothing is open to ask.
    applyDerivedStatus:
      dto.status === WorkshopTaskStatus.DONE
        ? applyDerivedStatus
        : async (client, tenant, order, next) =>
            next === WorkshopOrderStatus.COMPLETED &&
            !(await completesWithoutAsking(client, {
              tenantId: tenant,
              siteId,
              orderId: order,
            }))
              ? false
              : applyDerivedStatus(client, tenant, order, next),
    siteId,
    addsWork:
      dto.status !== undefined &&
      dto.status !== task.status &&
      dto.status !== WorkshopTaskStatus.DONE,
  });
}
