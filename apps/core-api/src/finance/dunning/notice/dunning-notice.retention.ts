import type { LegalEntityCountry } from '@prisma/client';

/** § 132 BAO / § 212 UGB (AT 7 years), § 147 AO / § 257 HGB (DE 8 years). */
const RETENTION_YEARS: Record<LegalEntityCountry, number> = { AT: 7, DE: 8 };

/** Retention ends with the end of the notice's calendar year plus the country's years. */
export function noticeRetainUntil(
  noticeDay: string,
  country: LegalEntityCountry,
): string {
  return `${Number(noticeDay.slice(0, 4)) + RETENTION_YEARS[country]}-12-31`;
}
