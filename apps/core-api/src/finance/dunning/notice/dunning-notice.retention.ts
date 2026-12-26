import type { LegalEntityCountry } from '@prisma/client';
import { statutoryRetainUntil } from '../../../common/retention/statutory-retention.js';

/** A notice is kept like a booking voucher (AT 7, DE 8 years; ADR-0059). */
export function noticeRetainUntil(
  noticeDay: string,
  country: LegalEntityCountry,
): string {
  return statutoryRetainUntil(noticeDay, 'BOOKING_VOUCHER', country);
}
