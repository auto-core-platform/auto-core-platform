import {
  VehicleOrderDateKind,
  VehicleOrderStatus,
  type Prisma,
} from '@prisma/client';
import type { VehicleOrderView } from './vehicle-order.dto.js';

/** Not received and not cancelled: counted as overdue, blocks the deactivation of its site. */
export const OPEN_VEHICLE_ORDER_STATUSES: VehicleOrderStatus[] = [
  VehicleOrderStatus.DRAFT,
  VehicleOrderStatus.ORDERED,
  VehicleOrderStatus.VIN_ASSIGNED,
];

export function isOpenVehicleOrder(status: VehicleOrderStatus): boolean {
  return OPEN_VEHICLE_ORDER_STATUSES.includes(status);
}

/** DATE column to `YYYY-MM-DD` (ADR-0045). */
export function toDay(value: Date | null | undefined): string | null {
  return value ? value.toISOString().slice(0, 10) : null;
}

export function fromDay(day: string): Date {
  return new Date(`${day}T00:00:00.000Z`);
}

/** `today` is the calendar day in the time zone of the site. */
export function vehicleOrderDateFlags(
  order: {
    status: VehicleOrderStatus;
    promised_date: Date | null;
    expected_date: Date | null;
  },
  today: string,
): { overdue: VehicleOrderDateKind[]; at_risk: boolean } {
  if (!isOpenVehicleOrder(order.status)) {
    return { overdue: [], at_risk: false };
  }
  const expected = toDay(order.expected_date);
  const promised = toDay(order.promised_date);
  const overdue: VehicleOrderDateKind[] = [];
  if (expected && expected < today) overdue.push(VehicleOrderDateKind.EXPECTED);
  if (promised && promised < today) overdue.push(VehicleOrderDateKind.PROMISED);
  return {
    overdue,
    at_risk: Boolean(expected && promised && expected > promised),
  };
}

/** First day of the month of `today` and of the month after it. */
function monthBounds(today: string): { from: Date; to: Date } {
  const from = fromDay(`${today.slice(0, 7)}-01`);
  const to = new Date(from);
  to.setUTCMonth(to.getUTCMonth() + 1);
  return { from, to };
}

export function vehicleOrderViewWhere(
  view: VehicleOrderView,
  today: string,
): Prisma.VehicleOrderWhereInput {
  const open = { status: { in: OPEN_VEHICLE_ORDER_STATUSES } };
  if (view === 'all') return {};
  if (view === 'cancelled') return { status: VehicleOrderStatus.CANCELLED };
  if (view === 'overdue') {
    const before = { lt: fromDay(today) };
    return {
      ...open,
      OR: [{ expected_date: before }, { promised_date: before }],
    };
  }
  if (view === 'arrives_this_month') {
    const { from, to } = monthBounds(today);
    return { ...open, expected_date: { gte: from, lt: to } };
  }
  return open;
}
