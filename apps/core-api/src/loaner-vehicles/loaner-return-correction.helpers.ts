import { LoanerBookingStatus, type Prisma } from '@prisma/client';
import type { CorrectLoanerReturnDto } from './dto/loaner-booking.dto.js';
import { recordLoanerDamages } from './loaner-damage.helpers.js';
import {
  formatLoanerPeriodBound,
  loanerCorrectionAboveNextHandoverException,
  loanerCorrectionEmptyException,
  loanerReturnNotCorrectableException,
} from './loaner.errors.js';

type ReturnedBooking = {
  id: string;
  loaner_vehicle_id: string;
  odometer_in: number | null;
  fuel_in: number | null;
  damage_notes_in: string | null;
  notes: string | null;
  updatedAt: Date;
};

function changeText(
  label: string,
  before: number | null,
  after: number,
  unit: string,
): string | null {
  return before === after
    ? null
    : `${label}${before ?? '–'}${unit} → ${after}${unit}`;
}

/** The values before and after the correction. An omitted damage text stays, an empty one clears it. */
export function resolveReturnCorrection(
  booking: Pick<ReturnedBooking, 'odometer_in' | 'fuel_in' | 'damage_notes_in'>,
  dto: CorrectLoanerReturnDto,
) {
  const damageNotesIn =
    dto.damageNotesIn === undefined
      ? booking.damage_notes_in
      : dto.damageNotesIn.trim() || null;
  const addedDamages = dto.newDamages?.length ?? 0;
  const changes = [
    changeText('km ', booking.odometer_in, dto.odometerIn, ''),
    changeText('Tank ', booking.fuel_in, dto.fuelIn, '%'),
    damageNotesIn === booking.damage_notes_in
      ? null
      : `"${booking.damage_notes_in ?? '–'}" → "${damageNotesIn ?? '–'}"`,
    addedDamages > 0 ? `+${addedDamages} ⚠` : null,
  ].filter((change): change is string => change !== null);
  return { damageNotesIn, changes };
}

/** History line kept in the booking note; locale-neutral because it is stored. */
export function buildReturnCorrectionNote(
  notes: string | null,
  changes: string[],
  reason: string,
  now: Date,
): string {
  const line = `✎ ${formatLoanerPeriodBound(now)} · ${changes.join(' · ')} · ${reason}`;
  return [notes, line].filter(Boolean).join('\n');
}

/**
 * Writes the correction of the last return: booking values, added damages and the vehicle record.
 * Never touches the order lines, so an already charged loaner cost stays as it is.
 */
export async function applyLoanerReturnCorrection(
  tx: Prisma.TransactionClient,
  params: {
    tenantId: string;
    siteId: string;
    booking: ReturnedBooking;
    vehicleId: string;
    dto: CorrectLoanerReturnDto;
    reason: string;
    now: Date;
  },
): Promise<void> {
  const { tenantId, booking, dto } = params;
  const vehicleScope = {
    tenant_id: tenantId,
    loaner_vehicle_id: booking.loaner_vehicle_id,
  };
  const lastReturn = await tx.loanerBooking.findFirst({
    where: { ...vehicleScope, status: LoanerBookingStatus.RETURNED },
    orderBy: { returned_at: 'desc' },
    select: { id: true },
  });
  if (lastReturn?.id !== booking.id) {
    throw loanerReturnNotCorrectableException();
  }
  const { damageNotesIn, changes } = resolveReturnCorrection(booking, dto);
  if (changes.length === 0) {
    throw loanerCorrectionEmptyException();
  }
  if (dto.odometerIn !== booking.odometer_in) {
    const onLoan = await tx.loanerBooking.findFirst({
      where: { ...vehicleScope, status: LoanerBookingStatus.HANDED_OVER },
      select: { odometer_out: true },
    });
    if (onLoan?.odometer_out != null && dto.odometerIn > onLoan.odometer_out) {
      throw loanerCorrectionAboveNextHandoverException(onLoan.odometer_out);
    }
  }
  // `updatedAt` guards against a second correction overwriting the history line of the first.
  const result = await tx.loanerBooking.updateMany({
    where: {
      tenant_id: tenantId,
      id: booking.id,
      status: LoanerBookingStatus.RETURNED,
      updatedAt: booking.updatedAt,
      loaner_vehicle: { site_id: params.siteId },
    },
    data: {
      odometer_in: dto.odometerIn,
      fuel_in: dto.fuelIn,
      damage_notes_in: damageNotesIn,
      notes: buildReturnCorrectionNote(
        booking.notes,
        changes,
        params.reason,
        params.now,
      ),
    },
  });
  if (result.count === 0) {
    throw loanerReturnNotCorrectableException();
  }
  await recordLoanerDamages(tx, {
    tenantId,
    loanerVehicleId: booking.loaner_vehicle_id,
    bookingId: booking.id,
    phase: 'RETURN',
    damages: dto.newDamages,
  });
  // A higher reading from another source stays; only the corrected return's own value is lowered.
  await tx.vehicle.updateMany({
    where: {
      tenant_id: tenantId,
      id: params.vehicleId,
      OR: [
        { mileage: booking.odometer_in },
        { mileage: null },
        { mileage: { lt: dto.odometerIn } },
      ],
    },
    data: { mileage: dto.odometerIn },
  });
}
