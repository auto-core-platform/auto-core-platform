import {
  WorkshopCheckInStatus,
  WorkshopOrderStatus,
  WorkshopPartLineExecutionStatus,
  WorkshopTaskStatus,
} from '@prisma/client';
import {
  orderEstimateState,
  type EstimateStateVersion,
} from './workshop-order-estimate-state.js';

/**
 * AUT-4022: what an order hangs on and since when. The order of the causes follows the "Nächster Schritt" line of
 * the order (`core-web/src/features/workshop/next-step.ts`); the list adds waiting tasks, the missed pickup and the
 * missing mechanic.
 */
export const WORKSHOP_ORDER_BLOCKER_KINDS = [
  'CHECK_IN_OPEN',
  'AWAITING_APPROVAL',
  'OVER_APPROVAL',
  'WAITING_PARTS',
  'WAITING_CUSTOMER',
  'PARTS_MISSING',
  'PARTS_TO_PICK',
  'READY_FOR_BILLING',
  'PICKUP_OVERDUE',
  'NO_MECHANIC',
  'NO_TASKS',
  'WORK_RUNNING',
  'WAITING_FOR_ARRIVAL',
  'WAITING_TO_START',
  'CAR_WITH_CUSTOMER',
  'CALL_CUSTOMER',
] as const;

export type WorkshopOrderBlockerKind =
  (typeof WORKSHOP_ORDER_BLOCKER_KINDS)[number];

export interface WorkshopOrderBlocker {
  kind: WorkshopOrderBlockerKind;
  /** `null` while nothing is waiting yet: the appointment is still ahead. */
  since: Date | null;
  /** Missing parts (PARTS_MISSING), parts to pick (PARTS_TO_PICK) or finished tasks (WORK_RUNNING). */
  count?: number;
  /** All tasks of the order (WORK_RUNNING). */
  total?: number;
}

/** Statuses that have a reason; invoiced and cancelled orders have none. */
export const BLOCKER_ORDER_STATUSES: WorkshopOrderStatus[] = [
  WorkshopOrderStatus.SCHEDULED,
  WorkshopOrderStatus.INTAKE,
  WorkshopOrderStatus.IN_PROGRESS,
  WorkshopOrderStatus.COMPLETED,
];

type BlockerTask = {
  status: WorkshopTaskStatus;
  mechanic_id: string | null;
  status_changed_at: Date;
  line_items: Array<{
    id?: string;
    type: string;
    part_execution_status: WorkshopPartLineExecutionStatus | null;
    createdAt: Date;
  }>;
};

export interface WorkshopOrderBlockerInput {
  status: WorkshopOrderStatus;
  createdAt: Date;
  updatedAt: Date;
  scheduled_start_at: Date | null;
  pickup_promised_at: Date | null;
  car_with_customer_since?: Date | null;
  mechanic_id: string | null;
  check_in: { status: WorkshopCheckInStatus; createdAt: Date } | null;
  tasks: BlockerTask[];
  /** From `findMissingPartLineIds`; without it (sorting by `since` only) every open line counts as missing. */
  missingPartLineIds?: ReadonlySet<string>;
  estimates: Array<{
    versions: Array<
      Omit<EstimateStateVersion, 'overruns'> & {
        sent_at: Date | null;
        overruns: Array<{ is_open: boolean; detected_at: Date }>;
      }
    >;
  }>;
}

type Rule = (
  order: WorkshopOrderBlockerInput,
  now: Date,
) => WorkshopOrderBlocker | null;

const OPEN_PART_STATUSES: ReadonlyArray<string> = [
  WorkshopPartLineExecutionStatus.REQUESTED,
  WorkshopPartLineExecutionStatus.PENDING_PICK,
];

const earliest = (dates: Date[]) =>
  new Date(Math.min(...dates.map((date) => date.getTime())));
const latest = (dates: Date[]) =>
  new Date(Math.max(...dates.map((date) => date.getTime())));

const isOpen = (order: WorkshopOrderBlockerInput) =>
  order.status !== WorkshopOrderStatus.COMPLETED;

/**
 * Start of a wait that hangs on the appointment: nothing waits before it, so an advance booking has none yet. An
 * order without an appointment waits since it was opened.
 */
const waitingSince = (order: WorkshopOrderBlockerInput, now: Date) => {
  if (!order.scheduled_start_at) return order.createdAt;
  return order.scheduled_start_at <= now ? order.scheduled_start_at : null;
};

const checkInOpen: Rule = (order, now) => {
  if (
    order.status !== WorkshopOrderStatus.INTAKE &&
    order.status !== WorkshopOrderStatus.IN_PROGRESS
  ) {
    return null;
  }
  if (order.car_with_customer_since) return null;
  if (order.check_in?.status === WorkshopCheckInStatus.COMPLETED) return null;
  return {
    kind: 'CHECK_IN_OPEN',
    since: order.check_in?.createdAt ?? waitingSince(order, now),
  };
};

const estimateBlocker: Rule = (order, now) => {
  const state = orderEstimateState(order, now);
  const version = order.estimates[0]?.versions[0];
  if (state === 'PENDING') {
    return {
      kind: 'AWAITING_APPROVAL',
      since: version?.sent_at ?? order.createdAt,
    };
  }
  if (state !== 'DEVIATES') return null;
  const detected = version?.overruns
    .filter((overrun) => overrun.is_open)
    .map((overrun) => overrun.detected_at);
  return {
    kind: 'OVER_APPROVAL',
    since: detected?.length ? earliest(detected) : order.updatedAt,
  };
};

/** The longest waiting task counts; its status timestamp stays put on line-item writes. */
const waitingTask: Rule = (order) => {
  for (const kind of ['WAITING_PARTS', 'WAITING_CUSTOMER'] as const) {
    const waiting = order.tasks.filter((task) => task.status === kind);
    if (waiting.length > 0) {
      return {
        kind,
        since: earliest(waiting.map((task) => task.status_changed_at)),
      };
    }
  }
  return null;
};

function openPartLines(order: WorkshopOrderBlockerInput) {
  return order.tasks
    .filter((task) => task.status !== WorkshopTaskStatus.DONE)
    .flatMap((task) => task.line_items)
    .filter(
      (line) =>
        line.type === 'PART' &&
        OPEN_PART_STATUSES.includes(line.part_execution_status ?? ''),
    );
}

function missingPartLines(order: WorkshopOrderBlockerInput) {
  const open = openPartLines(order);
  const missing = order.missingPartLineIds;
  return missing
    ? open.filter((line) => line.id && missing.has(line.id))
    : open;
}

/**
 * AUT-4621: the customer has the car. Without a planned next visit and with every part there, the workshop
 * has to call; otherwise the order waits for the visit or the part.
 */
const carAway: Rule = (order) => {
  if (!order.car_with_customer_since || !isOpen(order)) return null;
  const call =
    order.scheduled_start_at === null && missingPartLines(order).length === 0;
  return {
    kind: call ? 'CALL_CUSTOMER' : 'CAR_WITH_CUSTOMER',
    since: order.car_with_customer_since,
  };
};

/**
 * Missing parts first, else parts that only need picking. A planned part is no wait before the appointment: a new part
 * line starts as `PENDING_PICK`. `since` is the same for both, so sorting needs no stock data.
 */
const openParts: Rule = (order, now) => {
  const lines = openPartLines(order);
  if (lines.length === 0) return null;
  const appointment = waitingSince(order, now);
  const missing = missingPartLines(order).length;
  return {
    kind: missing > 0 ? 'PARTS_MISSING' : 'PARTS_TO_PICK',
    since:
      appointment &&
      latest([appointment, earliest(lines.map((line) => line.createdAt))]),
    count: missing || lines.length,
  };
};

const readyForBilling: Rule = (order) => {
  const allDone =
    order.tasks.length > 0 &&
    order.tasks.every((task) => task.status === WorkshopTaskStatus.DONE);
  if (order.status !== WorkshopOrderStatus.COMPLETED && !allDone) return null;
  return {
    kind: 'READY_FOR_BILLING',
    since: order.tasks.length
      ? latest(order.tasks.map((task) => task.status_changed_at))
      : order.updatedAt,
  };
};

const pickupOverdue: Rule = (order, now) =>
  isOpen(order) && order.pickup_promised_at && order.pickup_promised_at < now
    ? { kind: 'PICKUP_OVERDUE', since: order.pickup_promised_at }
    : null;

const noMechanic: Rule = (order, now) =>
  isOpen(order) &&
  !order.mechanic_id &&
  !order.tasks.some((task) => task.mechanic_id)
    ? { kind: 'NO_MECHANIC', since: waitingSince(order, now) }
    : null;

const progress: Rule = (order, now) => {
  const since = waitingSince(order, now);
  if (order.status === WorkshopOrderStatus.SCHEDULED) {
    return { kind: 'WAITING_FOR_ARRIVAL', since };
  }
  if (order.status === WorkshopOrderStatus.INTAKE) {
    return { kind: 'WAITING_TO_START', since };
  }
  if (order.tasks.length === 0) return { kind: 'NO_TASKS', since };
  return {
    kind: 'WORK_RUNNING',
    since,
    count: order.tasks.filter((task) => task.status === WorkshopTaskStatus.DONE)
      .length,
    total: order.tasks.length,
  };
};

const RULES: Rule[] = [
  checkInOpen,
  estimateBlocker,
  carAway,
  waitingTask,
  openParts,
  readyForBilling,
  pickupOverdue,
  noMechanic,
  progress,
];

/** First matching cause wins; `null` for invoiced and cancelled orders. */
export function deriveWorkshopOrderBlocker(
  order: WorkshopOrderBlockerInput,
  now: Date = new Date(),
): WorkshopOrderBlocker | null {
  if (!BLOCKER_ORDER_STATUSES.includes(order.status)) return null;
  for (const rule of RULES) {
    const blocker = rule(order, now);
    if (blocker) return blocker;
  }
  return null;
}
