import { ConflictException } from '@nestjs/common';
import { LoanerBookingStatus, Prisma } from '@prisma/client';
import { ACTIVE_LOANER_BOOKING_STATUSES } from '../loaner-vehicles/loaner.constants.js';
import { formatLoanerPeriodBound } from '../loaner-vehicles/loaner.errors.js';
import { lockVehicleForPartyWrite } from '../vehicle/vehicle-party.writer.js';

export const VEHICLE_SALE_ON_LOAN = 'VEHICLE_SALE_ON_LOAN';

/** AUT-3982: a car that is out with a customer as a loaner cannot be invoiced. */
export async function assertVehicleNotOnLoan(
  tx: Prisma.TransactionClient,
  tenantId: string,
  vehicleId: string,
): Promise<void> {
  // Across sites on purpose: a loan from any site blocks the sale.
  const carBookings = {
    tenant_id: tenantId,
    loaner_vehicle: { vehicle_id: vehicleId },
  };
  const open = await tx.loanerBooking.findFirst({
    where: {
      ...carBookings,
      status: { in: [...ACTIVE_LOANER_BOOKING_STATUSES] },
    },
    select: { id: true },
  });
  if (!open) return;
  // Same row lock as the hand-over, so a loan cannot start while the car is invoiced.
  await lockVehicleForPartyWrite(tx, tenantId, vehicleId);
  const loan = await tx.loanerBooking.findFirst({
    where: { ...carBookings, status: LoanerBookingStatus.HANDED_OVER },
    select: {
      planned_to: true,
      customer: {
        select: { first_name: true, last_name: true, company_name: true },
      },
    },
  });
  if (!loan) return;
  const { company_name, first_name, last_name } = loan.customer;
  throw new ConflictException({
    code: VEHICLE_SALE_ON_LOAN,
    message: 'Vehicle is out on loan and cannot be invoiced until returned.',
    customerName:
      company_name || [first_name, last_name].filter(Boolean).join(' '),
    returnDate: formatLoanerPeriodBound(loan.planned_to),
  });
}
