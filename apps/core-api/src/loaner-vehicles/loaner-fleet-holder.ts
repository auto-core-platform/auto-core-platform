import { LoanerBookingStatus, Prisma } from '@prisma/client';

/**
 * A fleet vehicle that a customer holds (sold or reassigned) has left the fleet. It stays
 * listed only while it is still out on a loan, so it can be taken back.
 */
export function fleetListHolderFilter(
  tenantId: string,
): Prisma.LoanerVehicleWhereInput {
  return {
    OR: [
      { vehicle: { is: { customer_id: null } } },
      {
        bookings: {
          some: {
            tenant_id: tenantId,
            status: LoanerBookingStatus.HANDED_OVER,
          },
        },
      },
    ],
  };
}

/** Row lock shared by hand-over and vehicle sale, so a loan cannot start while the car is invoiced. */
export async function lockLoanerFleetRow(
  tx: Prisma.TransactionClient,
  tenantId: string,
  vehicleId: string,
): Promise<void> {
  await tx.$queryRaw`SELECT "id" FROM "loaner_vehicles" WHERE "tenant_id" = ${tenantId} AND "vehicle_id" = ${vehicleId} FOR UPDATE`;
}
