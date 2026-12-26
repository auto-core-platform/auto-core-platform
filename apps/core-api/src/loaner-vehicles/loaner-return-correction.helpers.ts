import { LoanerBookingStatus, type Prisma } from '@prisma/client';
import type { CorrectLoanerReturnDto } from './dto/loaner-booking.dto.js';
import {
  assertLoanerTimeFree,
  boundLoanerReturnTime,
  resolveLoanerActualTime,
} from './loaner-actual-time.helpers.js';
import {
  applyLoanerFeeCorrection,
  type LoanerFeeBooking,
  type LoanerFeeCorrection,
} from './loaner-fee-correction.helpers.js';
import { recordLoanerDamages } from './loaner-damage.helpers.js';
import {
  formatLoanerPeriodBound,
  loanerCorrectionAboveNextHandoverException,
  loanerCorrectionEmptyException,
  loanerReturnNotCorrectableException,
} from './loaner.errors.js';

type ReturnedBooking = LoanerFeeBooking & {
  planned_from: Date;
  handed_over_at: Date | null;
  returned_at: Date | null;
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

export type CorrectedLoanerTimes = {
  handedOverAt: Date;
  returnedAt: Date;
  /** The old values; a booking without a real handover starts at its plan. */
  previous: { handedOverAt: Date; returnedAt: Date };
};

const sameMinute = (a: Date, b: Date) =>
  Math.floor(a.getTime() / 60_000) === Math.floor(b.getTime() / 60_000);

/** An omitted time, or the same minute as stored, keeps the stored one. */
function correctedTime(
  entered: string | undefined,
  stored: Date,
  now: Date,
): Date {
  if (!entered || sameMinute(new Date(entered), stored)) return stored;
  return resolveLoanerActualTime(entered, now);
}

export function resolveCorrectedTimes(
  booking: Pick<ReturnedBooking, 'planned_from' | 'handed_over_at'> & {
    returned_at: Date;
  },
  dto: Pick<CorrectLoanerReturnDto, 'handedOverAt' | 'returnedAt'>,
  now: Date,
): CorrectedLoanerTimes {
  const previous = {
    handedOverAt: booking.handed_over_at ?? booking.planned_from,
    returnedAt: booking.returned_at,
  };
  const handedOverAt = correctedTime(
    dto.handedOverAt,
    previous.handedOverAt,
    now,
  );
  const returnedAt = correctedTime(dto.returnedAt, previous.returnedAt, now);
  const changed =
    handedOverAt !== previous.handedOverAt ||
    returnedAt !== previous.returnedAt;
  return {
    handedOverAt,
    returnedAt: changed
      ? boundLoanerReturnTime(returnedAt, handedOverAt)
      : returnedAt,
    previous,
  };
}

function timeChangeText(label: string, before: Date, after: Date) {
  return before.getTime() === after.getTime()
    ? null
    : `${label} ${formatLoanerPeriodBound(before)} → ${formatLoanerPeriodBound(after)}`;
}

/** Checks the corrected period against the other loans and returns the columns that change. */
async function correctedTimeColumns(
  tx: Prisma.TransactionClient,
  params: {
    tenantId: string;
    booking: ReturnedBooking;
    times: CorrectedLoanerTimes;
    enteredById: string | null;
    now: Date;
  },
) {
  const { times, booking, now, enteredById } = params;
  const handover = times.handedOverAt !== times.previous.handedOverAt;
  const returned = times.returnedAt !== times.previous.returnedAt;
  if (!handover && !returned) return undefined;
  const start = await assertLoanerTimeFree(tx, {
    tenantId: params.tenantId,
    loanerVehicleId: booking.loaner_vehicle_id,
    bookingId: booking.id,
    from: times.handedOverAt,
    to: times.returnedAt,
  });
  return {
    ...(handover && {
      handed_over_at: start,
      handover_entered_at: now,
      handover_entered_by_user_id: enteredById,
    }),
    ...(returned && {
      returned_at: times.returnedAt,
      return_entered_at: now,
      return_entered_by_user_id: enteredById,
    }),
  };
}

/** The values before and after the correction. An omitted damage text stays, an empty one clears it. */
export function resolveReturnCorrection(
  booking: Pick<ReturnedBooking, 'odometer_in' | 'fuel_in' | 'damage_notes_in'>,
  dto: CorrectLoanerReturnDto,
  times?: CorrectedLoanerTimes,
) {
  const damageNotesIn =
    dto.damageNotesIn === undefined
      ? booking.damage_notes_in
      : dto.damageNotesIn.trim() || null;
  const addedDamages = dto.newDamages?.length ?? 0;
  const changes = [
    times &&
      timeChangeText('⇤', times.previous.handedOverAt, times.handedOverAt),
    times && timeChangeText('⇥', times.previous.returnedAt, times.returnedAt),
    changeText('km ', booking.odometer_in, dto.odometerIn, ''),
    changeText('Tank ', booking.fuel_in, dto.fuelIn, '%'),
    damageNotesIn === booking.damage_notes_in
      ? null
      : `"${booking.damage_notes_in ?? '–'}" → "${damageNotesIn ?? '–'}"`,
    addedDamages > 0 ? `+${addedDamages} ⚠` : null,
  ].filter((change): change is string => Boolean(change));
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
 * Writes the correction of the last return: booking values, times, added damages and the vehicle record.
 * Changed times recalculate an open loaner cost; a billed one stays as it is and its difference is returned.
 */
export async function applyLoanerReturnCorrection(
  tx: Prisma.TransactionClient,
  params: {
    tenantId: string;
    siteId: string;
    booking: ReturnedBooking;
    vehicleId: string;
    dto: CorrectLoanerReturnDto;
    times: CorrectedLoanerTimes;
    enteredById: string | null;
    reason: string;
    now: Date;
  },
): Promise<LoanerFeeCorrection | undefined> {
  const { tenantId, booking, dto, times } = params;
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
  const { damageNotesIn, changes } = resolveReturnCorrection(
    booking,
    dto,
    times,
  );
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
  const timeColumns = await correctedTimeColumns(tx, params);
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
      ...timeColumns,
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
  if (!timeColumns) return undefined;
  const after = {
    from: timeColumns.handed_over_at ?? times.handedOverAt,
    to: times.returnedAt,
  };
  // The copy kept after a customer erasure answers "who had the car" too.
  await tx.loanerDriverRecord.updateMany({
    where: { tenant_id: tenantId, loaner_booking_id: booking.id },
    data: { handed_over_at: after.from, returned_at: after.to },
  });
  return applyLoanerFeeCorrection(tx, {
    tenantId,
    siteId: params.siteId,
    booking,
    before: {
      from: times.previous.handedOverAt,
      to: times.previous.returnedAt,
    },
    after,
  });
}
