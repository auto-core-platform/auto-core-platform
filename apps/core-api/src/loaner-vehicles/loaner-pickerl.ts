import type { Prisma } from '@prisma/client';
import { attachPickerlDue } from '../vehicle/pickerl/attach-pickerl-due.js';
import { toViennaDayString } from '../vehicle/pickerl/pickerl-date.util.js';
import { loanerPickerlExpiredException } from './loaner.errors.js';

/** What the §57a computation needs from the vehicle of a loaner (AUT-3997). */
export function loanerPickerlVehicleSelect(tenantId: string) {
  return {
    hu_au_applies: true,
    hu_au_due_date: true,
    first_registration_date: true,
    pickerl_annual: true,
    inspection_records: {
      where: { tenant_id: tenantId },
      select: {
        inspected_on: true,
        plaketten_valid_until_year: true,
        plaketten_valid_until_month: true,
        source: true,
        external_inspection_result_id: true,
      },
    },
  } satisfies Prisma.VehicleSelect;
}

export type LoanerPickerlVehicle = Parameters<typeof attachPickerlDue>[0];

export type LoanerPickerl = {
  /** Sticker month, YYYY-MM. */
  dueMonth: string;
  /** Last tolerated day, YYYY-MM-DD; no hand-over after it. */
  latestValidUntil: string;
};

/** True when the query loaded the vehicle with `loanerPickerlVehicleSelect`. */
export function isLoanerPickerlLoaded(
  vehicle: Partial<LoanerPickerlVehicle> | undefined,
): vehicle is LoanerPickerlVehicle {
  return vehicle?.inspection_records !== undefined;
}

/** The Vienna calendar day of an instant, as the UTC midnight the computation compares with. */
function viennaDay(instant: Date): Date {
  return new Date(`${toViennaDayString(instant)}T00:00:00.000Z`);
}

/** Null while the due date is unknown: then nothing is shown and nothing is blocked. */
export function resolveLoanerPickerl(
  vehicle: LoanerPickerlVehicle,
  at: Date,
): LoanerPickerl | null {
  // The loaner hint and hand-over block are §57a rules; no HU/AU rule replaces them (AUT-4309).
  if (vehicle.hu_au_applies) return null;
  const { pickerl_due } = attachPickerlDue(vehicle, viennaDay(at));
  const { status, due_month, latest_valid_until } = pickerl_due;
  if (status === 'UNKNOWN' || !due_month || !latest_valid_until) return null;
  return { dueMonth: due_month, latestValidUntil: latest_valid_until };
}

/** A car past its tolerance period is not handed over. */
export function assertLoanerPickerlValidAt(
  vehicle: LoanerPickerlVehicle,
  handedOverAt: Date,
): void {
  const pickerl = resolveLoanerPickerl(vehicle, handedOverAt);
  if (pickerl && toViennaDayString(handedOverAt) > pickerl.latestValidUntil) {
    throw loanerPickerlExpiredException(pickerl.latestValidUntil);
  }
}
