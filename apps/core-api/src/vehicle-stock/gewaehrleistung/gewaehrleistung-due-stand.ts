import {
  FollowUpOutcome,
  FollowUpStatus,
  WorkshopOrderStatus,
  type Prisma,
} from '@prisma/client';
import { viennaMidnightUtc } from '../../finance/receivables/receivables-items.js';
import {
  FOLLOW_UP_DUE_FILTER,
  FOLLOW_UP_STAND_OPEN,
  followUpStatusForOutcome,
  type FollowUpStandFilter,
} from '../../follow-up/follow-up.status.js';
import { viennaIsoDay } from './gewaehrleistung-status.js';

/*
 * The stand of a Gewährleistung case follows the real appointment (AUT-3663): it is derived from the workshop orders
 * of the vehicle at read time, so booking and cancelling an order change it without a second step.
 * A case is done when an appointment stands (or took place after it was agreed) or the customer declined without a
 * resubmission day; a decline with a day stays in progress (AUT-3672).
 */

export type DueScope = { tenantId: string; siteIds: readonly string[] };

const VISITED_STATUSES: WorkshopOrderStatus[] = [
  WorkshopOrderStatus.COMPLETED,
  WorkshopOrderStatus.INVOICED,
];

const startOfViennaDay = (instant: Date) =>
  viennaMidnightUtc(viennaIsoDay(instant));

/** Vehicle already in the workshop, or booked for today or later. A past booking nobody turned up to does not count. */
export function upcomingAppointmentWhere(
  now: Date,
): Prisma.WorkshopOrderWhereInput {
  return {
    OR: [
      {
        status: {
          in: [WorkshopOrderStatus.INTAKE, WorkshopOrderStatus.IN_PROGRESS],
        },
      },
      {
        status: WorkshopOrderStatus.SCHEDULED,
        scheduled_start_at: { gte: startOfViennaDay(now) },
      },
    ],
  };
}

export function isUpcomingAppointment(
  order: { status: WorkshopOrderStatus; scheduled_start_at: Date | null },
  now: Date,
): boolean {
  if (order.status !== WorkshopOrderStatus.SCHEDULED) {
    return !VISITED_STATUSES.includes(order.status);
  }
  return (
    order.scheduled_start_at !== null &&
    order.scheduled_start_at >= startOfViennaDay(now)
  );
}

/**
 * Sales whose agreed appointment took place: the current entry is "Termin vereinbart" and a finished order of the
 * vehicle was scheduled or created after that entry. A visit that was over before the agreement does not count.
 * Prisma cannot compare the two instants inside one filter.
 */
export async function findAttendedSaleIds(
  db: {
    followUpEntry: Pick<Prisma.TransactionClient['followUpEntry'], 'findMany'>;
  },
  { tenantId, siteIds }: DueScope,
  saleIds?: string[],
): Promise<string[]> {
  const entries = await db.followUpEntry.findMany({
    where: {
      tenant_id: tenantId,
      is_current: true,
      outcome: FollowUpOutcome.APPOINTMENT_BOOKED,
      vehicle_sale_id: saleIds ? { in: saleIds } : { not: null },
      vehicle_sale: {
        is: {
          tenant_id: tenantId,
          site_id: { in: [...siteIds] },
        },
      },
    },
    select: {
      vehicle_sale_id: true,
      created_at: true,
      vehicle_sale: {
        select: {
          vehicle: {
            select: {
              workshop_orders: {
                where: {
                  tenant_id: tenantId,
                  site_id: { in: [...siteIds] },
                  status: { in: VISITED_STATUSES },
                },
                select: { scheduled_start_at: true, createdAt: true },
              },
            },
          },
        },
      },
    },
  });
  return entries.flatMap((entry) => {
    const attended = entry.vehicle_sale?.vehicle.workshop_orders.some(
      (order) =>
        order.createdAt >= entry.created_at ||
        (order.scheduled_start_at !== null &&
          order.scheduled_start_at >= entry.created_at),
    );
    return attended && entry.vehicle_sale_id ? [entry.vehicle_sale_id] : [];
  });
}

/** The resubmission day is a calendar date; "today" is the Vienna day. */
const viennaDate = (instant: Date) =>
  new Date(`${viennaIsoDay(instant)}T00:00:00.000Z`);

/** Current entry with a resubmission day today or earlier. */
function resubmissionDueWhere(
  tenantId: string,
  now: Date,
): Prisma.VehicleSaleWhereInput {
  return {
    follow_up_entries: {
      some: {
        tenant_id: tenantId,
        is_current: true,
        follow_up_on: { lte: viennaDate(now) },
      },
    },
  };
}

/** Current entry with a resubmission day after today: the case sits at the end of the list until then. */
export function resubmissionLaterWhere(
  tenantId: string,
  now: Date,
): Prisma.VehicleSaleWhereInput {
  return {
    follow_up_entries: {
      some: {
        tenant_id: tenantId,
        is_current: true,
        follow_up_on: { gt: viennaDate(now) },
      },
    },
  };
}

/** List filter of one stand; `undefined` when nothing is filtered. */
export function gewaehrleistungStandWhere(
  stand: Exclude<FollowUpStandFilter, 'ALL'>,
  scope: DueScope,
  attendedSaleIds: string[],
  now: Date,
): Prisma.VehicleSaleWhereInput {
  const current = { is_current: true };
  const booked: Prisma.VehicleSaleWhereInput = {
    OR: [
      {
        vehicle: {
          is: {
            workshop_orders: {
              some: {
                tenant_id: scope.tenantId,
                site_id: { in: [...scope.siteIds] },
                ...upcomingAppointmentWhere(now),
              },
            },
          },
        },
      },
      { id: { in: attendedSaleIds } },
    ],
  };
  const done: Prisma.VehicleSaleWhereInput = {
    OR: [
      booked,
      {
        follow_up_entries: {
          some: {
            ...current,
            outcome: FollowUpOutcome.DECLINED,
            follow_up_on: null,
          },
        },
      },
    ],
  };
  switch (stand) {
    case FOLLOW_UP_STAND_OPEN:
      return {
        NOT: booked,
        follow_up_entries: { none: current },
      };
    case FollowUpStatus.IN_PROGRESS:
      return { NOT: done, follow_up_entries: { some: current } };
    case FollowUpStatus.DONE:
      return done;
    case 'ACTIVE':
      return { OR: [{ NOT: done }, resubmissionDueWhere(scope.tenantId, now)] };
    case FOLLOW_UP_DUE_FILTER:
      return resubmissionDueWhere(scope.tenantId, now);
  }
}

/** The filter for a requested stand, including the lookup it needs. */
export async function resolveGewaehrleistungStandWhere(
  db: Parameters<typeof findAttendedSaleIds>[0],
  scope: DueScope,
  stand: FollowUpStandFilter | undefined,
  now: Date,
): Promise<Prisma.VehicleSaleWhereInput | undefined> {
  if (stand === undefined || stand === 'ALL') return undefined;
  return gewaehrleistungStandWhere(
    stand,
    scope,
    stand === FOLLOW_UP_DUE_FILTER ? [] : await findAttendedSaleIds(db, scope),
    now,
  );
}

/** Stand of one case, the row counterpart of {@link gewaehrleistungStandWhere}. */
export function gewaehrleistungStand(
  outcome: FollowUpOutcome | undefined,
  booked: boolean,
  resubmission = false,
): typeof FOLLOW_UP_STAND_OPEN | FollowUpStatus {
  if (booked || (outcome === FollowUpOutcome.DECLINED && !resubmission))
    return FollowUpStatus.DONE;
  return outcome ? FollowUpStatus.IN_PROGRESS : FOLLOW_UP_STAND_OPEN;
}

/**
 * Status stored with (and returned for) a new entry: "Termin vereinbart" alone does not close the case. The
 * appointment counts at the site of the sale, which need not be the active one (AUT-3658).
 */
export async function gewaehrleistungEntryStatus(
  db: {
    vehicleSale: Pick<Prisma.TransactionClient['vehicleSale'], 'findFirst'>;
    workshopOrder: Pick<Prisma.TransactionClient['workshopOrder'], 'findFirst'>;
  },
  { tenantId, siteIds, saleId }: DueScope & { saleId: string },
  outcome: FollowUpOutcome,
  now: Date,
  resubmission = false,
): Promise<FollowUpStatus> {
  const sale = await db.vehicleSale.findFirst({
    where: { id: saleId, tenant_id: tenantId, site_id: { in: [...siteIds] } },
    select: { site_id: true, vehicle_id: true },
  });
  const booked = sale?.site_id
    ? await db.workshopOrder.findFirst({
        where: {
          tenant_id: tenantId,
          site_id: sale.site_id,
          vehicle_id: sale.vehicle_id,
          ...upcomingAppointmentWhere(now),
        },
        select: { id: true },
      })
    : null;
  if (booked) return FollowUpStatus.DONE;
  const staysOpen =
    outcome === FollowUpOutcome.APPOINTMENT_BOOKED ||
    (outcome === FollowUpOutcome.DECLINED && resubmission);
  return staysOpen
    ? FollowUpStatus.IN_PROGRESS
    : followUpStatusForOutcome(outcome);
}
