import { siteDay } from '../common/i18n/vienna-date-time.js';
import { laborLineHours } from '../common/labor/labor-line-hours.js';
import { formatLocalDate } from '../workshop/workshop-planner.time.js';
import { clockedMs } from '../workshop/clocked-duration.js';
import {
  PartsReservationStatus,
  Prisma,
  WorkshopOrderPriority,
  WorkshopOrderStatus,
  WorkshopPartLineExecutionStatus,
  WorkshopTaskStatus,
} from '@prisma/client';
import {
  listBlockingPartLineIds,
  type BlockingPartReservationInput,
} from '../parts-requisition/parts-requisition.helpers.js';
import type { MechanicQueueItemDto } from './dto/mechanic-queue-item.dto.js';
import type {
  MechanicLatestFindingDto,
  MechanicTaskDetailDto,
} from './dto/mechanic-task-detail.dto.js';

export const QUEUE_ORDER_STATUSES: WorkshopOrderStatus[] = [
  WorkshopOrderStatus.INTAKE,
  WorkshopOrderStatus.IN_PROGRESS,
];

/** Task statuses that remain visible even when scheduled for a previous day. */
export const ACTIVE_OR_BLOCKED_STATUSES: WorkshopTaskStatus[] = [
  WorkshopTaskStatus.IN_PROGRESS,
  WorkshopTaskStatus.WAITING_PARTS,
  WorkshopTaskStatus.WAITING_CUSTOMER,
  WorkshopTaskStatus.PAUSED,
];

/**
 * Builds the scheduled-date OR filter for the mechanic queue (ADR-0014 §3.1):
 *  - Unscheduled tasks are always included.
 *  - Today's scheduled tasks are always included.
 *  - Tasks scheduled for a previous day are only included when still
 *    active or blocked (carry-forward).
 */
export function buildScheduledDateFilter(
  today: Date,
  activeStatuses: WorkshopTaskStatus[],
): Prisma.WorkshopTaskWhereInput {
  return {
    OR: [
      { scheduled_date: null },
      { scheduled_date: today },
      {
        scheduled_date: { lt: today },
        status: { in: activeStatuses },
      },
    ],
  };
}

type AppointmentOrder = {
  scheduled_start_at?: Date | null;
  /** `name` is only loaded for a mechanic with several sites (AUT-3193). */
  site?: { timezone: string; name?: string } | null;
};

/**
 * AUT-3194: the day of a task is the order's appointment day in the site's time zone. `WorkshopTask.scheduled_date`
 * is only a copy taken when the task was created (no screen sets it on purpose), so it goes stale on a reschedule.
 */
function appointmentDay(order: AppointmentOrder): string | null {
  return order.scheduled_start_at
    ? formatLocalDate(
        order.scheduled_start_at,
        order.site?.timezone ?? 'Europe/Vienna',
      )
    : null;
}

export type RawQueueTaskRecord = {
  id: string;
  title: string;
  status: WorkshopTaskStatus;
  sequence: number;
  scheduled_date: Date | null;
  updatedAt: Date;
  workshop_order: AppointmentOrder & {
    id: string;
    order_number: string;
    reported_issue: string | null;
    workshop_note?: string | null;
    scheduled_end_at?: Date | null;
    priority?: WorkshopOrderPriority | null;
    pickup_promised_at?: Date | null;
    bay?: { id: string; name: string } | null;
    stagingLocation?: { code: string } | null;
    vehicle: {
      id: string;
      make: string;
      model: string;
      year: number;
      plate: string | null;
    };
  };
  bay: { id: string; name: string } | null;
  line_items: Array<{
    id: string;
    description: string;
    quantity: Prisma.Decimal | number;
    part_execution_status: WorkshopPartLineExecutionStatus | null;
    catalog_item_id: string | null;
    parts_reservations: BlockingPartReservationInput[];
  }>;
  /** Open labor entries of the requesting mechanic (ended_at = null). */
  labor_entries?: Array<{ started_at: Date }>;
};

export type RawTaskDetailRecord = {
  /** Ids of the task's §57a checklists (empty for every other task). */
  inspections?: Array<{ id: string }>;
  is_pickerl?: boolean;
  id: string;
  title: string;
  status: WorkshopTaskStatus;
  mechanic_notes: string | null;
  sequence: number;
  scheduled_date: Date | null;
  createdAt: Date;
  updatedAt: Date;
  workshop_order: AppointmentOrder & {
    id: string;
    order_number: string;
    reported_issue: string | null;
    workshop_note?: string | null;
    odometer: number | null;
    priority?: WorkshopOrderPriority | null;
    mechanic_id: string | null;
    bay_id: string | null;
    bay?: { id: string; name: string } | null;
    stagingLocation?: { code: string } | null;
    vehicle: {
      id: string;
      make: string;
      model: string;
      year: number;
      vin: string | null;
      plate: string | null;
    };
  };
  bay: { id: string; name: string } | null;
  mechanic_id: string | null;
  line_items: Array<{
    id: string;
    type: import('@prisma/client').WorkshopLineItemType;
    item_no: string;
    description: string;
    requested_text?: string | null;
    quantity: Prisma.Decimal | number;
    is_fixed_price?: boolean;
    standard_aw?: Prisma.Decimal | null;
    part_execution_status: WorkshopPartLineExecutionStatus | null;
    catalog_item?: { unit: string } | null;
  }>;
};

/**
 * AUT-4106: what of a part line lies ready in the job tote and what was already handed over, so a partial
 * quantity is visible and can be received. Zero quantities are left out.
 */
function handoverFields(
  lineItemId: string,
  reservations: ReadonlyArray<BlockingPartReservationInput>,
) {
  let staged = new Prisma.Decimal(0);
  let consumed = new Prisma.Decimal(0);
  for (const reservation of reservations) {
    if (
      reservation.workshop_task_line_item_id !== lineItemId ||
      reservation.status === PartsReservationStatus.CANCELLED
    ) {
      continue;
    }
    staged = staged.add(reservation.quantity_staged);
    consumed = consumed.add(reservation.quantity_consumed);
  }
  return {
    ...(staged.gt(0) ? { stagedQty: staged.toNumber() } : {}),
    ...(consumed.gt(0) ? { consumedQty: consumed.toNumber() } : {}),
  };
}

/**
 * Maps a raw Prisma workshop task record to MechanicQueueItemDto.
 */
export function mapToMechanicQueueItem(
  task: RawQueueTaskRecord,
): MechanicQueueItemDto {
  const order = task.workshop_order;
  const vehicle = order.vehicle;
  const bay = task.bay ?? order.bay ?? null; // task bay wins, else the order's bay (board assignment)
  const openLabor = task.labor_entries?.[0] ?? null;
  // Same rule as the task detail, so card and task never disagree on open parts.
  const blockingLineIds = listBlockingPartLineIds(
    task.line_items,
    task.line_items.flatMap((li) => li.parts_reservations),
  );

  return {
    taskId: task.id,
    taskTitle: task.title,
    taskStatus: task.status,
    orderId: order.id,
    orderNumber: order.order_number,
    siteName: order.site?.name ?? null,
    reportedComplaint: order.reported_issue ?? null,
    hasWorkshopNote: Boolean(order.workshop_note?.trim()),
    vehicle: {
      id: vehicle.id,
      make: vehicle.make,
      model: vehicle.model,
      year: vehicle.year,
      plate: vehicle.plate ?? null,
    },
    bay: bay ? { id: bay.id, name: bay.name } : null,
    stagingToteCode: order.stagingLocation?.code ?? null,
    sequence: task.sequence,
    scheduledDate: appointmentDay(order),
    orderScheduledStartAt: order.scheduled_start_at?.toISOString() ?? null,
    orderScheduledEndAt: order.scheduled_end_at?.toISOString() ?? null,
    priority: order.priority ?? null,
    pickupPromisedAt: order.pickup_promised_at?.toISOString() ?? null,
    hasOpenLaborEntry: openLabor !== null,
    laborStartedAt: openLabor ? openLabor.started_at : null,
    partLines: task.line_items.map((li) => ({
      id: li.id,
      description: li.description,
      qty: Number(li.quantity),
      partExecutionStatus: li.part_execution_status ?? null,
      blocksCompletion: blockingLineIds.has(li.id),
    })),
    updatedAt: task.updatedAt,
  } satisfies MechanicQueueItemDto;
}

export interface TaskLaborTime {
  startedAt: Date | null;
  minutesTotal: number;
}

/**
 * Sums labor entry durations in whole minutes; open entries run until `now`.
 */
export function sumLaborMinutes(
  entries: ReadonlyArray<{ started_at: Date; ended_at: Date | null }>,
  now: Date,
): number {
  const ms = entries.reduce((sum, e) => {
    return sum + clockedMs(e.started_at, e.ended_at ?? now);
  }, 0);
  return Math.floor(ms / 60000);
}

export type RunningTaskRecord = {
  started_at: Date;
  workshop_task: {
    id: string;
    title: string;
    workshop_order: {
      order_number: string;
      vehicle: { plate: string | null };
    };
  };
};

/**
 * Maps a raw Prisma workshop task record to MechanicTaskDetailDto.
 */
export function mapToMechanicTaskDetail(
  task: RawTaskDetailRecord,
  hasOpenLaborEntry: boolean,
  blockingLineIds: ReadonlySet<string> = new Set(),
  labor: TaskLaborTime = { startedAt: null, minutesTotal: 0 },
  runningElsewhere: RunningTaskRecord | null = null,
  latestFinding: MechanicLatestFindingDto | null = null,
  reservations: ReadonlyArray<BlockingPartReservationInput> = [],
): MechanicTaskDetailDto {
  const order = task.workshop_order;
  const vehicle = order.vehicle;
  const bay = task.bay ?? order.bay ?? null; // task bay wins, else the order's bay (board assignment)

  return {
    taskId: task.id,
    taskTitle: task.title,
    taskStatus: task.status,
    hasOpenLaborEntry,
    laborStartedAt: labor.startedAt ? labor.startedAt.toISOString() : null,
    laborMinutesTotal: labor.minutesTotal,
    runningTask: runningElsewhere
      ? {
          taskId: runningElsewhere.workshop_task.id,
          taskTitle: runningElsewhere.workshop_task.title,
          orderNumber:
            runningElsewhere.workshop_task.workshop_order.order_number,
          plate:
            runningElsewhere.workshop_task.workshop_order.vehicle.plate ?? null,
          startedAt: runningElsewhere.started_at,
        }
      : null,
    mechanicNotes: task.mechanic_notes ?? null,
    orderId: order.id,
    orderNumber: order.order_number,
    siteName: order.site?.name ?? null,
    reportedComplaint: order.reported_issue ?? null,
    workshopNote: order.workshop_note?.trim() || null,
    odometer: order.odometer,
    priority: order.priority ?? null,
    vehicle: {
      id: vehicle.id,
      make: vehicle.make,
      model: vehicle.model,
      year: vehicle.year,
      vin: vehicle.vin ?? null,
      plate: vehicle.plate ?? null,
    },
    bay: bay ? { id: bay.id, name: bay.name } : null,
    stagingToteCode: order.stagingLocation?.code ?? null,
    sequence: task.sequence,
    scheduledDate: appointmentDay(order),
    blockedByParts: blockingLineIds.size > 0,
    hasPickerlChecklist: Boolean(task.inspections?.length),
    isPickerlTask: Boolean(task.is_pickerl),
    lineItems: task.line_items.map((li) => ({
      id: li.id,
      type: li.type,
      itemNo: li.item_no,
      description: li.description,
      requestedText: li.requested_text ?? null,
      qty: Number(li.quantity),
      ...(li.type === 'LABOR'
        ? { plannedHours: laborLineHours(li).toNumber() }
        : {}),
      partExecutionStatus: li.part_execution_status ?? null,
      blocksCompletion: blockingLineIds.has(li.id),
      ...(li.catalog_item ? { unit: li.catalog_item.unit } : {}),
      ...handoverFields(li.id, reservations),
    })),
    latestFinding,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
  } satisfies MechanicTaskDetailDto;
}

const INTERRUPTED_STATUSES: ReadonlySet<WorkshopTaskStatus> = new Set([
  WorkshopTaskStatus.IN_PROGRESS,
  WorkshopTaskStatus.WAITING_PARTS,
  WorkshopTaskStatus.WAITING_CUSTOMER,
  WorkshopTaskStatus.PAUSED,
]);

/** 0 = running task's order, 1 = interrupted/started, 2 = not yet started. */
function queueTier(
  item: MechanicQueueItemDto,
  runningOrderIds: ReadonlySet<string>,
): number {
  if (runningOrderIds.has(item.orderId)) return 0;
  return INTERRUPTED_STATUSES.has(item.taskStatus) ? 1 : 2;
}

interface QueueRank {
  /** 0 = urgent, 1 = overdue, 2 = with a date, 3 = without a date. */
  bucket: number;
  /** Due day, followed by the deadline instant when it falls on that day. */
  due: string | null;
  tier: number;
}

/** Due day is the earlier of the planned day and the deadline day. */
function queueDue(item: MechanicQueueItemDto, now: Date) {
  // The promised pickup is the deadline; without one the appointment end is.
  const deadline = item.pickupPromisedAt ?? item.orderScheduledEndAt ?? null;
  const start = item.orderScheduledStartAt;
  const planned =
    item.scheduledDate ?? (start ? siteDay(new Date(start)) : null);
  const deadlineDay = deadline ? siteDay(new Date(deadline)) : null;
  const day = [planned, deadlineDay].filter((d) => d !== null).sort()[0];
  if (!day) return { due: null, overdue: false };
  const overdue = deadline ? new Date(deadline) < now : day < siteDay(now);
  // '~' sorts behind any time: a day without a deadline comes after timed ones.
  return { due: `${day} ${day === deadlineDay ? deadline : '~'}`, overdue };
}

function queueRank(
  item: MechanicQueueItemDto,
  runningOrderIds: ReadonlySet<string>,
  now: Date,
): QueueRank {
  const { due, overdue } = queueDue(item, now);
  let bucket = due ? 2 : 3;
  if (overdue) bucket = 1;
  if (item.priority === WorkshopOrderPriority.URGENT) bucket = 0;
  return { bucket, due, tier: queueTier(item, runningOrderIds) };
}

function compareDateStrings(a: string | null, b: string | null): number {
  if (a === b) return 0;
  if (!a) return 1;
  if (!b) return -1;
  return a < b ? -1 : 1;
}

function compareRanks(a: QueueRank, b: QueueRank): number {
  return (
    a.bucket - b.bucket || compareDateStrings(a.due, b.due) || a.tier - b.tier
  );
}

/**
 * Orders queue items for the mechanic (AUT-1489, AUT-3195):
 *  1. running tasks (open labor entry) first, newest start first;
 *  2. remaining tasks grouped per order, each order ranked by its most urgent
 *     task: urgent, overdue, by due date, without a date;
 *     on a tie the order of a running task, then interrupted before open,
 *     then input order;
 *  3. inside an order by task sequence.
 */
export function sortMechanicQueueItems(
  items: MechanicQueueItemDto[],
  now: Date = new Date(),
): MechanicQueueItemDto[] {
  const running = items
    .filter((i) => i.hasOpenLaborEntry)
    .sort(
      (a, b) =>
        (b.laborStartedAt?.getTime() ?? 0) - (a.laborStartedAt?.getTime() ?? 0),
    );
  const rest = items.filter((i) => !i.hasOpenLaborEntry);
  const runningOrderIds = new Set(running.map((i) => i.orderId));

  const ranks = new Map<string, QueueRank & { pos: number }>();
  rest.forEach((item, pos) => {
    const rank = queueRank(item, runningOrderIds, now);
    const current = ranks.get(item.orderId);
    if (!current || compareRanks(rank, current) < 0) {
      ranks.set(item.orderId, { ...rank, pos: current?.pos ?? pos });
    }
  });

  const sortedRest = [...rest].sort((a, b) => {
    if (a.orderId === b.orderId) return a.sequence - b.sequence;
    const ra = ranks.get(a.orderId)!;
    const rb = ranks.get(b.orderId)!;
    return compareRanks(ra, rb) || ra.pos - rb.pos;
  });

  return [...running, ...sortedRest];
}

/**
 * AUT-3193: tasks of the active site's orders come before the others; running tasks stay on top.
 * Stable, so the order from `sortMechanicQueueItems` holds inside both groups.
 */
export function putActiveSiteFirst(
  items: MechanicQueueItemDto[],
  activeOrderIds: ReadonlySet<string>,
): MechanicQueueItemDto[] {
  const group = (item: MechanicQueueItemDto): number => {
    if (item.hasOpenLaborEntry) return 0;
    return activeOrderIds.has(item.orderId) ? 1 : 2;
  };
  return [...items].sort((a, b) => group(a) - group(b));
}
