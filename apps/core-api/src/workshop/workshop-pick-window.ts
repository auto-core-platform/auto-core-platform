import {
  PartsReservationKind,
  Prisma,
  WorkshopOrderStatus,
} from '@prisma/client';
import { addWorkingDays } from '../common/calendar/working-days.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { resolveSiteTimeZone } from '../sales/helpers/invoice-number.helpers.js';
import { localMidnightUtc } from '../tyre-storage/tyre-prepare-list.read.js';
import { loadSiteCalendar } from '../tyre-storage/tyre-prepare-target-date.js';
import { addIsoDays, formatLocalDate } from './workshop-planner.time.js';

/** Statuses whose vehicle is in the shop: pickable whatever the appointment says. */
const ON_FLOOR_STATUSES: WorkshopOrderStatus[] = [
  WorkshopOrderStatus.INTAKE,
  WorkshopOrderStatus.IN_PROGRESS,
];

/** Statuses a pick may write to; planned orders additionally need the day window. */
export const PICK_WRITE_ORDER_STATUSES: WorkshopOrderStatus[] = [
  WorkshopOrderStatus.SCHEDULED,
  ...ON_FLOOR_STATUSES,
];

/** AUT-4079: planned orders are pickable from today up to and including the next working day. */
export interface PickWindow {
  todayStart: Date;
  tomorrowStart: Date;
  /** Exclusive: the midnight that ends the next working day of the site. */
  end: Date;
}

export const PICK_LIST_WHEN_VALUES = ['today', 'tomorrow', 'all'] as const;
export type PickListWhen = (typeof PICK_LIST_WHEN_VALUES)[number];

/** How a queue row differs from an ordinary on-floor job: planned ahead, or a box to put back. */
export type PickStage = 'PLANNED' | 'RETURN';

export async function resolvePickWindow(
  db: PrismaService | Prisma.TransactionClient,
  tenantId: string,
  siteId: string,
  now: Date = new Date(),
): Promise<PickWindow> {
  const [timeZone, calendar] = await Promise.all([
    resolveSiteTimeZone(db, tenantId, siteId),
    loadSiteCalendar(db, tenantId, siteId),
  ]);
  const today = formatLocalDate(now, timeZone);
  const tomorrow = addIsoDays(today, 1);
  const nextWorkingDay = addWorkingDays(today, 1, calendar) ?? tomorrow;
  return {
    todayStart: localMidnightUtc(timeZone, today),
    tomorrowStart: localMidnightUtc(timeZone, tomorrow),
    end: localMidnightUtc(timeZone, addIsoDays(nextWorkingDay, 1)),
  };
}

function isStartInPickWindow(start: Date | null, window: PickWindow): boolean {
  return start !== null && start >= window.todayStart && start < window.end;
}

/** Whether parts of this order may be staged now. */
export function isPickableNow(
  order: { status: WorkshopOrderStatus; scheduled_start_at: Date | null },
  window: PickWindow,
): boolean {
  if (ON_FLOOR_STATUSES.includes(order.status)) return true;
  return (
    order.status === WorkshopOrderStatus.SCHEDULED &&
    isStartInPickWindow(order.scheduled_start_at, window)
  );
}

/** Reads the site calendar only for planned orders: on-floor ones need no day window. */
export async function isOrderPickableNow(
  db: PrismaService | Prisma.TransactionClient,
  tenantId: string,
  siteId: string,
  order: { status: WorkshopOrderStatus; scheduled_start_at: Date | null },
): Promise<boolean> {
  if (ON_FLOOR_STATUSES.includes(order.status)) return true;
  if (order.status !== WorkshopOrderStatus.SCHEDULED) return false;
  return isPickableNow(order, await resolvePickWindow(db, tenantId, siteId));
}

function plannedWhere(from: Date, to: Date): Prisma.WorkshopOrderWhereInput {
  return {
    status: WorkshopOrderStatus.SCHEDULED,
    scheduled_start_at: { gte: from, lt: to },
  };
}

/** Status side of the pickable rows for one day filter. */
export function pickableStatusWhere(
  window: PickWindow,
  when: PickListWhen = 'all',
): Prisma.WorkshopOrderWhereInput {
  if (when === 'tomorrow') {
    return plannedWhere(window.tomorrowStart, window.end);
  }
  const plannedEnd = when === 'today' ? window.tomorrowStart : window.end;
  return {
    OR: [
      { status: { in: ON_FLOOR_STATUSES } },
      plannedWhere(window.todayStart, plannedEnd),
    ],
  };
}

/**
 * Boxes that must go back to stock: a cancelled or stopped order still holding its tote (both keep it until
 * the box is confirmed empty), or a planned order with picked parts whose appointment left the window.
 * Only picked (ON_HAND) stock counts: it could only be staged while the appointment was inside the window,
 * so it has moved since. Goods receipt stages ordered (REQUISITION) parts for any date; those stay in the box.
 */
export function returnOrderWhere(
  tenantId: string,
  window: PickWindow,
): Prisma.WorkshopOrderWhereInput {
  return {
    OR: [
      {
        status: WorkshopOrderStatus.CANCELLED,
        staging_location_id: { not: null },
      },
      // AUT-3202: stopped with billing, so completed or already invoiced.
      { aborted_at: { not: null }, staging_location_id: { not: null } },
      {
        status: WorkshopOrderStatus.SCHEDULED,
        OR: [
          { scheduled_start_at: null },
          { scheduled_start_at: { lt: window.todayStart } },
          { scheduled_start_at: { gte: window.end } },
        ],
        tasks: {
          some: {
            tenant_id: tenantId,
            line_items: {
              some: {
                tenant_id: tenantId,
                parts_reservations: {
                  some: {
                    tenant_id: tenantId,
                    kind: PartsReservationKind.ON_HAND,
                    quantity_staged: { gt: 0 },
                  },
                },
              },
            },
          },
        },
      },
    ],
  };
}

/** Flag of a queue row; only rows of the pick list query may be passed. */
export function pickStageOfRow(
  order: {
    status: WorkshopOrderStatus;
    scheduled_start_at: Date | null;
    aborted_at?: Date | null;
  },
  window: PickWindow,
  approval?: 'WAITING' | 'DECLINED',
): PickStage | null {
  if (
    order.status === WorkshopOrderStatus.CANCELLED ||
    order.aborted_at ||
    // AUT-3875: a declined order is only listed while parts for it are picked.
    approval === 'DECLINED'
  ) {
    return 'RETURN';
  }
  if (order.status !== WorkshopOrderStatus.SCHEDULED) return null;
  return isStartInPickWindow(order.scheduled_start_at, window)
    ? 'PLANNED'
    : 'RETURN';
}
