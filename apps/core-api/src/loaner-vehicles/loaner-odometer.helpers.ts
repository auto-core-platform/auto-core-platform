import { ApiProperty } from '@nestjs/swagger';
import { LoanerBookingStatus, type Prisma } from '@prisma/client';
import { resolveLoanerFeeQuantityDays } from '../workshop/workshop-loaner-fee.helpers.js';
import { LOANER_ODOMETER_JUMP_THRESHOLD_KM } from './loaner.constants.js';
import {
  loanerOdometerInConfirmRequiredException,
  loanerOdometerJumpConfirmRequiredException,
  loanerOdometerOutBelowLastException,
} from './loaner.errors.js';

export class LoanerLastOdometerResponseDto {
  @ApiProperty({ type: Number, nullable: true })
  odometer!: number | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'When the last return recorded this reading; null if it comes from the vehicle record only.',
  })
  recordedAt!: string | null;
}

/**
 * Last known odometer of a loaner: the value kept on the vehicle record (advanced by returns and
 * workshop acceptance), else the newest return reading. Always tenant-scoped.
 */
export async function findLoanerLastOdometer(
  tx: Pick<Prisma.TransactionClient, 'vehicle' | 'loanerBooking'>,
  tenantId: string,
  loanerVehicleId: string,
  vehicleId: string,
): Promise<LoanerLastOdometerResponseDto> {
  const [vehicle, lastReturn] = await Promise.all([
    tx.vehicle.findFirst({
      where: { id: vehicleId, tenant_id: tenantId },
      select: { mileage: true },
    }),
    tx.loanerBooking.findFirst({
      where: {
        tenant_id: tenantId,
        loaner_vehicle_id: loanerVehicleId,
        status: LoanerBookingStatus.RETURNED,
        odometer_in: { not: null },
      },
      orderBy: { returned_at: 'desc' },
      select: { odometer_in: true, returned_at: true },
    }),
  ]);
  const mileage = vehicle?.mileage ?? null;
  const returned = lastReturn?.odometer_in ?? null;
  if (mileage != null && (returned == null || mileage > returned)) {
    return { odometer: mileage, recordedAt: null };
  }
  if (returned != null) {
    return {
      odometer: returned,
      recordedAt: lastReturn?.returned_at?.toISOString() ?? null,
    };
  }
  return { odometer: null, recordedAt: null };
}

/** Rejects a hand-over reading below the last one; a jump above the threshold needs confirmation. */
export function assertHandOverOdometerPlausible(
  odometerOut: number,
  lastOdometer: number | null,
  confirmedJump: boolean | undefined,
): void {
  if (lastOdometer == null) {
    return;
  }
  if (odometerOut < lastOdometer) {
    throw loanerOdometerOutBelowLastException(lastOdometer);
  }
  if (
    odometerOut - lastOdometer > LOANER_ODOMETER_JUMP_THRESHOLD_KM &&
    !confirmedJump
  ) {
    throw loanerOdometerJumpConfirmRequiredException(lastOdometer);
  }
}

/** Rejects an unconfirmed return reading that means an implausible distance for the loan duration. */
export function assertReturnOdometerPlausible(
  booking: {
    odometer_out: number | null;
    handed_over_at: Date | null;
    planned_from: Date;
  },
  odometerIn: number,
  returnedAt: Date,
  confirmed: boolean | undefined,
): void {
  if (booking.odometer_out == null || confirmed) {
    return;
  }
  const days = resolveLoanerFeeQuantityDays(
    (booking.handed_over_at ?? booking.planned_from).toISOString(),
    returnedAt.toISOString(),
  );
  const drivenKm = odometerIn - booking.odometer_out;
  if (drivenKm > LOANER_ODOMETER_JUMP_THRESHOLD_KM * days) {
    throw loanerOdometerInConfirmRequiredException(drivenKm, days);
  }
}
