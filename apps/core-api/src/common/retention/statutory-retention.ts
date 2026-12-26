import type { LegalEntityCountry } from '@prisma/client';

/**
 * Statutory retention periods of business documents, by country of the legal entity (ADR-0059).
 *
 * Checked at the official source gesetze-im-internet.de on 2026-12-23 (AUT-4346, own research,
 * not checked by a tax adviser):
 * - DE: § 147 (3) AO (books and annual accounts 10, booking vouchers 8, business letters and other
 *   documents 6 years), § 14b (1) UStG (invoices 8 years). The period starts with the end of the
 *   calendar year (§ 147 (4) AO). Art. 97 § 19a EGAO applies the 8 years to every voucher whose old
 *   period had not ended on 31 Dec 2024. https://www.gesetze-im-internet.de/ao_1977/__147.html
 *   https://www.gesetze-im-internet.de/ustg_1980/__14b.html
 * - AT: 7 years, § 132 BAO and § 212 UGB.
 *
 * The result is the earliest end. A period keeps running while a document matters for a tax whose
 * assessment period is open (§ 147 (3) AO), so nothing may be deleted automatically because of it.
 */
export type RetentionCategory =
  'BOOKS_AND_ACCOUNTS' | 'BOOKING_VOUCHER' | 'BUSINESS_LETTER';

const RETENTION_YEARS: Record<
  LegalEntityCountry,
  Record<RetentionCategory, number>
> = {
  AT: { BOOKS_AND_ACCOUNTS: 7, BOOKING_VOUCHER: 7, BUSINESS_LETTER: 7 },
  DE: { BOOKS_AND_ACCOUNTS: 10, BOOKING_VOUCHER: 8, BUSINESS_LETTER: 6 },
};

/** Without a known country the longest period of all countries applies. */
export function statutoryRetentionYears(
  category: RetentionCategory,
  country: LegalEntityCountry | null,
): number {
  return country
    ? RETENTION_YEARS[country][category]
    : Math.max(...Object.values(RETENTION_YEARS).map((y) => y[category]));
}

/** `YYYY-12-31`: the end of the document's calendar year plus the statutory years. */
export function statutoryRetainUntil(
  documentDay: string,
  category: RetentionCategory,
  country: LegalEntityCountry | null,
): string {
  const years = statutoryRetentionYears(category, country);
  return `${Number(documentDay.slice(0, 4)) + years}-12-31`;
}
