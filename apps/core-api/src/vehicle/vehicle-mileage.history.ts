import type { Prisma } from '@prisma/client';
import type { VehicleMileageReadingDto } from './dto/vehicle-mileage.dto.js';

const HISTORY_LIMIT = 50;

type Scope = {
  tenantId: string;
  siteIds: string[];
  vehicleId: string;
};

function reading(
  mileage: number | null,
  at: Date | null,
  source: VehicleMileageReadingDto['source'],
  orderNumber: string | null = null,
): VehicleMileageReadingDto[] {
  if (mileage === null || at === null) return [];
  return [{ mileage, recordedAt: at.toISOString(), source, orderNumber }];
}

async function orderReadings(tx: Prisma.TransactionClient, scope: Scope) {
  const orders = await tx.workshopOrder.findMany({
    where: {
      tenant_id: scope.tenantId,
      site_id: { in: scope.siteIds },
      vehicle_id: scope.vehicleId,
      odometer: { not: null },
    },
    orderBy: { odometer_recorded_at: 'desc' },
    take: HISTORY_LIMIT,
    select: {
      odometer: true,
      order_number: true,
      odometer_recorded_at: true,
    },
  });
  return orders.flatMap((order) =>
    reading(
      order.odometer,
      order.odometer_recorded_at,
      'ORDER',
      order.order_number,
    ),
  );
}

async function visitReadings(tx: Prisma.TransactionClient, scope: Scope) {
  const visits = await tx.workshopOrderVisit.findMany({
    where: {
      tenant_id: scope.tenantId,
      workshop_order: {
        tenant_id: scope.tenantId,
        site_id: { in: scope.siteIds },
        vehicle_id: scope.vehicleId,
      },
    },
    orderBy: { left_at: 'desc' },
    take: HISTORY_LIMIT,
    select: {
      left_at: true,
      left_odometer: true,
      returned_at: true,
      returned_odometer: true,
      workshop_order: { select: { order_number: true } },
    },
  });
  return visits.flatMap((visit) => {
    const orderNumber = visit.workshop_order.order_number;
    return [
      ...reading(visit.left_odometer, visit.left_at, 'ORDER', orderNumber),
      ...reading(
        visit.returned_odometer,
        visit.returned_at,
        'ORDER',
        orderNumber,
      ),
    ];
  });
}

async function loanerReadings(tx: Prisma.TransactionClient, scope: Scope) {
  const bookings = await tx.loanerBooking.findMany({
    where: {
      tenant_id: scope.tenantId,
      loaner_vehicle: {
        tenant_id: scope.tenantId,
        site_id: { in: scope.siteIds },
        vehicle_id: scope.vehicleId,
      },
    },
    orderBy: { planned_from: 'desc' },
    take: HISTORY_LIMIT,
    select: {
      handed_over_at: true,
      odometer_out: true,
      returned_at: true,
      odometer_in: true,
    },
  });
  return bookings.flatMap((booking) => [
    ...reading(booking.odometer_out, booking.handed_over_at, 'LOANER'),
    ...reading(booking.odometer_in, booking.returned_at, 'LOANER'),
  ]);
}

async function manualReadings(tx: Prisma.TransactionClient, scope: Scope) {
  const entries = await tx.vehicleMileageEntry.findMany({
    where: { tenant_id: scope.tenantId, vehicle_id: scope.vehicleId },
    orderBy: { recorded_at: 'desc' },
    take: HISTORY_LIMIT,
    select: { mileage: true, recorded_at: true },
  });
  return entries.flatMap((entry) =>
    reading(entry.mileage, entry.recorded_at, 'MANUAL'),
  );
}

/** Every dated odometer reading of one vehicle in the caller's sites, newest first. */
export async function loadVehicleMileageHistory(
  tx: Prisma.TransactionClient,
  scope: Scope,
): Promise<VehicleMileageReadingDto[]> {
  const readings = await Promise.all([
    manualReadings(tx, scope),
    orderReadings(tx, scope),
    visitReadings(tx, scope),
    loanerReadings(tx, scope),
  ]);
  return readings
    .flat()
    .sort((a, b) => String(b.recordedAt).localeCompare(String(a.recordedAt)))
    .slice(0, HISTORY_LIMIT);
}

/** The value on the vehicle, dated by the newest reading that carries the same figure. */
export function currentVehicleMileage(
  mileage: number | null,
  history: VehicleMileageReadingDto[],
): VehicleMileageReadingDto | null {
  if (mileage === null) return null;
  return (
    history.find((entry) => entry.mileage === mileage) ?? {
      mileage,
      recordedAt: null,
      source: 'VEHICLE',
      orderNumber: null,
    }
  );
}
