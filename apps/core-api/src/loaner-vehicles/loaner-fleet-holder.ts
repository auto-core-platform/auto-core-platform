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
