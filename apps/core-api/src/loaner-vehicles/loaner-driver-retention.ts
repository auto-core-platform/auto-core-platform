import { LegalEntityCountry } from '@prisma/client';

/** AUT-3987: range a legal entity may configure. */
export const LOANER_DRIVER_RETENTION_MIN_MONTHS = 12;
export const LOANER_DRIVER_RETENTION_MAX_MONTHS = 36;

const DEFAULT_MONTHS: Record<LegalEntityCountry, number> = {
  [LegalEntityCountry.AT]: 13,
  [LegalEntityCountry.DE]: 12,
};

export interface LoanerRetentionSource {
  country_iso: LegalEntityCountry;
  loaner_driver_retention_months: number | null;
}

/** Prisma select of the legal entity behind a booking's loaner vehicle. */
export const LOANER_RETENTION_SELECT = {
  site: {
    select: {
      legal_entity: {
        select: { country_iso: true, loaner_driver_retention_months: true },
      },
    },
  },
} as const;

/** Calendar months after the return; a day that does not exist in the target month becomes its last day. */
export function loanerDriverRetentionEnd(
  returnedAt: Date,
  entity: LoanerRetentionSource,
): Date {
  const months =
    entity.loaner_driver_retention_months ?? DEFAULT_MONTHS[entity.country_iso];
  const end = new Date(returnedAt);
  end.setUTCDate(1);
  end.setUTCMonth(end.getUTCMonth() + months);
  const lastDay = new Date(
    Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 0),
  ).getUTCDate();
  end.setUTCDate(Math.min(returnedAt.getUTCDate(), lastDay));
  return end;
}
