import {
  ConflictException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  AuditLogAction,
  Prisma,
  VehicleSaleStatus,
  VehicleStockStatus,
} from '@prisma/client';
import { AUDIT_OMITTED_MARKER } from '../audit/audit-field-policy.js';
import { viennaIsoDay } from './gewaehrleistung/gewaehrleistung-status.js';
import { privatePartyId } from './financing/vehicle-sale-financing.rules.js';

/** Virtual `stock_status` filter value: reserved vehicles whose validity day has passed. */
export const RESERVATION_EXPIRED_FILTER = 'RESERVATION_EXPIRED';

/** Audit entity type of the reservation journal of a vehicle. */
export const RESERVATION_AUDIT_ENTITY = 'VehicleReservation';

export type ReservationEvent =
  'RESERVED' | 'RESERVATION_CHANGED' | 'RESERVATION_RELEASED';

/**
 * What the reservation journal stores (AUT-2667): IDs and structured values only. The customer name is resolved when
 * the history is read; the free-text note is never stored, only the marker that one was set.
 */
export type ReservationSnapshot = {
  customer_id: string | null;
  reserved_until: string | null;
  note: typeof AUDIT_OMITTED_MARKER | null;
  deposit: string | null;
};

type ReservationRow = {
  reserved_for_customer_id: string | null;
  reserved_until: Date | null;
  reservation_note: string | null;
  reservation_deposit?: Prisma.Decimal | number | string | null;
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

/**
 * The deposit paid on a sale: a draft reads the vehicle's reservation for this buyer (a reservation for someone else
 * blocks the sale), a finalized sale what was frozen then.
 */
export function saleReservationDeposit(sale: {
  status: VehicleSaleStatus;
  customer_id: string;
  reservation_deposit_snapshot: Prisma.Decimal | null;
  /** AUT-4600: on a leasing sale the driver reserved the car, not the company. */
  financing?: { driver_customer_id: string | null } | null;
  vehicle: {
    reserved_for_customer_id: string | null;
    reservation_deposit: Prisma.Decimal | null;
  };
}): Prisma.Decimal | null {
  const reserved =
    sale.vehicle.reserved_for_customer_id === privatePartyId(sale)
      ? sale.vehicle.reservation_deposit
      : null;
  const amount =
    sale.status === VehicleSaleStatus.DRAFT
      ? reserved
      : sale.reservation_deposit_snapshot;
  return amount && Number(amount) > 0 ? amount : null;
}

export function reservationSnapshot(row: ReservationRow): ReservationSnapshot {
  return {
    customer_id: row.reserved_for_customer_id ?? null,
    reserved_until: row.reserved_until
      ? row.reserved_until.toISOString().slice(0, 10)
      : null,
    note: row.reservation_note ? AUDIT_OMITTED_MARKER : null,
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

export const VEHICLE_RESERVATION_CHANGED = 'VEHICLE_RESERVATION_CHANGED';
export const RESERVATION_UNTIL_IN_PAST = 'RESERVATION_UNTIL_IN_PAST';

/** AUT-3596: a new reservation holds through today (Vienna) or later, never only in the past. */
export function assertReservationUntilNotPast(
  customerId: string | null | undefined,
  until: string | null | undefined,
  now: Date = new Date(),
): void {
  if (customerId && until && until < viennaIsoDay(now)) {
    throw new UnprocessableEntityException({
      code: RESERVATION_UNTIL_IN_PAST,
      message: 'The reservation cannot end in the past.',
    });
  }
}

/** The reservation a client saw when it decided to write. */
export type ExpectedReservation = {
  expected_reserved_for_customer_id?: string | null;
  expected_reserved_at?: string | null;
};

/** Where-clause part that lets a reservation write through only while the client's view still holds. */
export function expectedReservationWhere(
  expected: ExpectedReservation,
): Prisma.VehicleWhereInput {
  const { expected_reserved_at: reservedAt } = expected;
  return {
    reserved_for_customer_id:
      expected.expected_reserved_for_customer_id ?? null,
    ...(reservedAt === undefined
      ? {}
      : { reserved_at: reservedAt ? new Date(reservedAt) : null }),
  };
}

type CurrentReservation = {
  reserved_for_customer_id: string | null;
  reserved_at: Date | null;
  reserved_for_customer: Parameters<typeof customerDisplayName>[0];
  reserved_by: {
    firstName: string | null;
    lastName: string | null;
    email: string;
  } | null;
};

export function reservationMatches(
  current: CurrentReservation,
  expected: ExpectedReservation,
): boolean {
  const { expected_reserved_at: reservedAt } = expected;
  if (
    current.reserved_for_customer_id !==
    (expected.expected_reserved_for_customer_id ?? null)
  ) {
    return false;
  }
  if (reservedAt === undefined) return true;
  return (
    (current.reserved_at?.getTime() ?? null) ===
    (reservedAt ? new Date(reservedAt).getTime() : null)
  );
}

/** 409 body naming the reservation that is there now: its customer and who made it. */
export function reservationChangedError(current: CurrentReservation) {
  const by = current.reserved_by;
  const customerName = customerDisplayName(current.reserved_for_customer);
  const reservedByName = by
    ? [by.firstName, by.lastName].filter(Boolean).join(' ') || by.email
    : null;
  return new ConflictException({
    code: VEHICLE_RESERVATION_CHANGED,
    message: 'The reservation changed in the meantime',
    ...(current.reserved_for_customer_id
      ? { customerId: current.reserved_for_customer_id }
      : {}),
    ...(customerName ? { customerName } : {}),
    ...(reservedByName ? { reservedByName } : {}),
    ...(current.reserved_at
      ? { reservedAt: current.reserved_at.toISOString() }
      : {}),
  });
}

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
  noteChanged = false,
  depositResolution: string | null = null,
) {
  return {
    entityType: RESERVATION_AUDIT_ENTITY,
    entityId: vehicleId,
    action: AuditLogAction.UPDATE,
    actorUserId,
    before: before as unknown as Prisma.InputJsonValue,
    after: after as unknown as Prisma.InputJsonValue,
    diff: {
      event,
      note_changed: noteChanged,
      ...(depositResolution ? { deposit_resolution: depositResolution } : {}),
    } as Prisma.InputJsonValue,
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

/** Customer ID -> display name, resolved tenant-scoped when the history is read. */
export type ReservationCustomerNames = ReadonlyMap<string, string>;

/** Customer IDs a journal page refers to; names stored in old rows are ignored. */
export function reservationHistoryCustomerIds(
  rows: ReservationAuditRow[],
): string[] {
  const ids = new Set<string>();
  for (const row of rows) {
    for (const snapshot of [asSnapshot(row.before), asSnapshot(row.after)]) {
      if (typeof snapshot.customer_id === 'string')
        ids.add(snapshot.customer_id);
    }
  }
  return [...ids];
}

function asDiff(diff: unknown): {
  event?: ReservationEvent;
  deposit_resolution?: string;
} {
  return diff ?? {};
}

/** One journal line of the reservation history: what happened, who did it, for whom and until when. */
export function mapReservationHistory(
  rows: ReservationAuditRow[],
  customerNames: ReservationCustomerNames = new Map(),
  actorNames: ReadonlyMap<string, string> = new Map(),
) {
  const nameOf = (customerId: string | null | undefined) =>
    (customerId ? customerNames.get(customerId) : undefined) ?? null;
  return rows.map((row) => {
    const before = asSnapshot(row.before);
    const after = asSnapshot(row.after);
    const diff = asDiff(row.diff);
    return {
      id: row.id,
      occurred_at: row.occurred_at,
      event: diff.event ?? null,
      actor_name:
        (row.actor_user_id && actorNames.get(row.actor_user_id)) || null,
      customer_name: nameOf(after.customer_id ?? before.customer_id),
      previous_customer_name: nameOf(before.customer_id),
      reserved_until: after.reserved_until ?? null,
      deposit: after.deposit ?? null,
      previous_deposit: before.deposit ?? null,
      deposit_resolution: diff.deposit_resolution ?? null,
      note: null,
    };
  });
}
