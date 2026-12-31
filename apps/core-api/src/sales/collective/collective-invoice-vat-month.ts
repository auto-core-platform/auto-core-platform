import type { LegalEntityCountry } from '@prisma/client';

function monthBefore(month: string): string {
  const date = new Date(`${month}-01T00:00:00.000Z`);
  date.setUTCMonth(date.getUTCMonth() - 1);
  return date.toISOString().slice(0, 7);
}

/**
 * Whether the VAT may belong to a month before the invoice. Austria moves the tax by one month when the invoice comes
 * later (section 19 (2) UStG); in Germany the invoice date does not move it (section 13 UStG).
 */
export function vatMayBelongToOldMonth(
  country: LegalEntityCountry,
  billedMonth: string,
  issueMonth: string,
): boolean {
  const firstUnaffected =
    country === 'AT' ? monthBefore(issueMonth) : issueMonth;
  return billedMonth < firstUnaffected;
}
