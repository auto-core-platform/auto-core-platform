import { NotificationEventType, type Prisma } from '@prisma/client';

/** The salesperson of the car: seller of its latest sale that is not cancelled, else who reserved it. */
export async function findSalespersonUserId(
  tx: Prisma.TransactionClient,
  tenantId: string,
  siteId: string,
  vehicleId: string,
): Promise<string | null> {
  const sale = await tx.vehicleSale.findFirst({
    where: {
      tenant_id: tenantId,
      site_id: siteId,
      vehicle_id: vehicleId,
      status: { not: 'CANCELLED' },
      seller_employee_id: { not: null },
    },
    orderBy: { createdAt: 'desc' },
    select: { seller_employee: { select: { user_id: true } } },
  });
  if (sale?.seller_employee?.user_id) return sale.seller_employee.user_id;
  const vehicle = await tx.vehicle.findFirst({
    where: { id: vehicleId, tenant_id: tenantId },
    select: { reserved_by_user_id: true },
  });
  return vehicle?.reserved_by_user_id ?? null;
}

export function arrivalFindingPush(params: {
  tenantId: string;
  checkId: string;
  userId: string;
}) {
  return {
    tenantId: params.tenantId,
    eventType: NotificationEventType.VEHICLE_ARRIVAL_FINDING,
    occurrenceId: params.checkId,
    userId: params.userId,
    sourceEntityType: 'VehicleArrivalCheck',
    sourceEntityId: params.checkId,
  };
}
