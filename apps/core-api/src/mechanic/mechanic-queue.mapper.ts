import { laborLineHours } from '../common/labor/labor-line-hours.js';
import {
  Prisma,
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

export type RawQueueTaskRecord = {
  id: string;
  title: string;
  status: WorkshopTaskStatus;
  sequence: number;
  scheduled_date: Date | null;
  updatedAt: Date;
  workshop_order: {
    id: string;
    order_number: string;
    reported_issue: string | null;
    site?: { name: string } | null;
    scheduled_start_at?: Date | null;
    scheduled_end_at?: Date | null;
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
  id: string;
  title: string;
  status: WorkshopTaskStatus;
  mechanic_notes: string | null;
  sequence: number;
  scheduled_date: Date | null;
  createdAt: Date;
  updatedAt: Date;
  workshop_order: {
    id: string;
    order_number: string;
    reported_issue: string | null;
    odometer: number | null;
    mechanic_id: string | null;
    bay_id: string | null;
    site?: { name: string } | null;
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
  }>;
};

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
    scheduledDate: task.scheduled_date
      ? task.scheduled_date.toISOString().split('T')[0]
      : null,
    orderScheduledStartAt: order.scheduled_start_at?.toISOString() ?? null,
    orderScheduledEndAt: order.scheduled_end_at?.toISOString() ?? null,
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
    const end = e.ended_at ?? now;
    return sum + Math.max(0, end.getTime() - e.started_at.getTime());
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
    odometer: order.odometer,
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
    scheduledDate: task.scheduled_date
      ? task.scheduled_date.toISOString().split('T')[0]
      : null,
    blockedByParts: blockingLineIds.size > 0,
    hasPickerlChecklist: Boolean(task.inspections?.length),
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

/** 0 = running (open labor), 1 = interrupted/started, 2 = not yet started. */
function queueTier(item: MechanicQueueItemDto): number {
  if (item.hasOpenLaborEntry) return 0;
  return INTERRUPTED_STATUSES.has(item.taskStatus) ? 1 : 2;
}

function compareDateStrings(a?: string | null, b?: string | null): number {
  if (a === b) return 0;
  if (!a) return 1;
  if (!b) return -1;
  return a < b ? -1 : 1;
}

/**
 * Orders queue items for the mechanic (AUT-1489):
 *  1. running tasks (open labor entry) first, newest start first;
 *  2. remaining tasks grouped per order; the order of a running task first,
 *     then orders ranked by their most urgent
 *     task (interrupted before open), then planned date, then input order;
 *  3. inside an order by task sequence.
 */
export function sortMechanicQueueItems(
  items: MechanicQueueItemDto[],
): MechanicQueueItemDto[] {
  const running = items
    .filter((i) => i.hasOpenLaborEntry)
    .sort(
      (a, b) =>
        (b.laborStartedAt?.getTime() ?? 0) - (a.laborStartedAt?.getTime() ?? 0),
    );
  const rest = items.filter((i) => !i.hasOpenLaborEntry);

  const rank = new Map<
    string,
    { tier: number; date: string | null; pos: number }
  >();
  // An order holding the running task stays right behind the running block.
  running.forEach((item, pos) => {
    if (!rank.has(item.orderId)) {
      rank.set(item.orderId, {
        tier: -1,
        date: null,
        pos: pos - running.length,
      });
    }
  });
  rest.forEach((item, pos) => {
    const tier = queueTier(item);
    const date = item.scheduledDate ?? null;
    const current = rank.get(item.orderId);
    if (
      !current ||
      tier < current.tier ||
      (tier === current.tier && compareDateStrings(date, current.date) < 0)
    ) {
      rank.set(item.orderId, { tier, date, pos: current?.pos ?? pos });
    }
  });

  const sortedRest = [...rest].sort((a, b) => {
    if (a.orderId !== b.orderId) {
      const ra = rank.get(a.orderId)!;
      const rb = rank.get(b.orderId)!;
      return (
        ra.tier - rb.tier ||
        compareDateStrings(ra.date, rb.date) ||
        ra.pos - rb.pos
      );
    }
    return a.sequence - b.sequence;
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
