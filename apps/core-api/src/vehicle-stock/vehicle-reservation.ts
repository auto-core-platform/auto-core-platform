import { AuditLogAction, Prisma, VehicleStockStatus } from '@prisma/client';
import { viennaIsoDay } from './gewaehrleistung/gewaehrleistung-status.js';

/** Virtual `stock_status` filter value: reserved vehicles whose validity day has passed. */
export const RESERVATION_EXPIRED_FILTER = 'RESERVATION_EXPIRED';

/** Audit entity type of the reservation journal of a vehicle. */
export const RESERVATION_AUDIT_ENTITY = 'VehicleReservation';

export type ReservationEvent =
  'RESERVED' | 'RESERVATION_CHANGED' | 'RESERVATION_RELEASED';

export type ReservationSnapshot = {
  customer_id: string | null;
  customer_name: string | null;
  reserved_until: string | null;
  note: string | null;
  deposit: string | null;
};

type ReservationRow = {
  reserved_for_customer_id: string | null;
  reserved_until: Date | null;
  reservation_note: string | null;
  reservation_deposit?: Prisma.Decimal | number | string | null;
  reserved_for_customer?: {
    first_name: string;
    last_name: string;
    company_name: string | null;
  } | null;
};

export function customerDisplayName(
  customer: {
    first_name: string;
    last_name: string;
    company_name?: string | null;
  } | null,
): string | null {
  if (!customer) return null;
  return (
    customer.company_name ||
    `${customer.first_name} ${customer.last_name}`.trim()
  );
}

export function reservationSnapshot(
  row: ReservationRow,
  customerName: string | null = customerDisplayName(
    row.reserved_for_customer ?? null,
  ),
): ReservationSnapshot {
  return {
    customer_id: row.reserved_for_customer_id ?? null,
    customer_name: customerName,
    reserved_until: row.reserved_until
      ? row.reserved_until.toISOString().slice(0, 10)
      : null,
    note: row.reservation_note ?? null,
    deposit:
      row.reservation_deposit === null || row.reservation_deposit === undefined
        ? null
        : new Prisma.Decimal(row.reservation_deposit).toFixed(2),
  };
}

/** What a reservation patch did, or null when the patch leaves the reservation alone. */
export function reservationEvent(
  currentCustomerId: string | null,
  requestedCustomerId: string | null | undefined,
): ReservationEvent | null {
  if (requestedCustomerId === undefined) return null;
  if (requestedCustomerId === null) {
    return currentCustomerId ? 'RESERVATION_RELEASED' : null;
  }
  return currentCustomerId ? 'RESERVATION_CHANGED' : 'RESERVED';
}

/** Where-clause part: reserved vehicles whose last valid day lies before today (Vienna). */
export function expiredReservationWhere(
  now: Date = new Date(),
): Prisma.VehicleWhereInput {
  return {
    stock_status: VehicleStockStatus.RESERVED,
    reserved_until: { lt: new Date(`${viennaIsoDay(now)}T00:00:00.000Z`) },
  };
}

export type ReservationDetails = {
  reserved_until?: string | null;
  reservation_note?: string | null;
  reservation_deposit?: number | null;
};

/** Columns of a new reservation (details default to empty) or all cleared on release. */
export function reservationColumns(
  customerId: string | null,
  details: ReservationDetails,
  actorUserId: string | undefined,
  now: Date,
): Prisma.VehicleUncheckedUpdateManyInput {
  if (customerId === null) {
    return {
      reserved_until: null,
      reservation_note: null,
      reservation_deposit: null,
      reserved_at: null,
      reserved_by_user_id: null,
    };
  }
  return {
    reserved_until: details.reserved_until
      ? new Date(`${details.reserved_until}T00:00:00.000Z`)
      : null,
    reservation_note: details.reservation_note?.trim() || null,
    reservation_deposit: details.reservation_deposit ?? null,
    reserved_at: now,
    reserved_by_user_id: actorUserId ?? null,
  };
}

export function reservationAuditParams(
  vehicleId: string,
  event: ReservationEvent,
  before: ReservationSnapshot,
  after: ReservationSnapshot,
  actorUserId: string | undefined,
) {
  return {
    entityType: RESERVATION_AUDIT_ENTITY,
    entityId: vehicleId,
    action: AuditLogAction.UPDATE,
    actorUserId,
    before: before as unknown as Prisma.InputJsonValue,
    after: after as unknown as Prisma.InputJsonValue,
    diff: { event } as Prisma.InputJsonValue,
  };
}

type ReservationAuditRow = {
  id: string;
  occurred_at: Date;
  actor_user_id: string | null;
  before: Prisma.JsonValue;
  after: Prisma.JsonValue;
  diff: Prisma.JsonValue;
};

function asSnapshot(value: Prisma.JsonValue): Partial<ReservationSnapshot> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value
    : {};
}

/** One journal line of the reservation history: what happened, who did it, for whom and until when. */
export function mapReservationHistory(
  rows: ReservationAuditRow[],
  actorNames: ReadonlyMap<string, string> = new Map(),
) {
  return rows.map((row) => {
    const before = asSnapshot(row.before);
    const after = asSnapshot(row.after);
    const diff = row.diff as { event?: ReservationEvent } | null;
    return {
      id: row.id,
      occurred_at: row.occurred_at,
      event: diff?.event ?? null,
      actor_name:
        (row.actor_user_id && actorNames.get(row.actor_user_id)) || null,
      customer_name: after.customer_name ?? before.customer_name ?? null,
      previous_customer_name: before.customer_name ?? null,
      reserved_until: after.reserved_until ?? null,
      note: after.note ?? null,
    };
  });
}
