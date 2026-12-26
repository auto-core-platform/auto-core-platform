import { LegacyDocumentType, type LegalEntityCountry } from '@prisma/client';
import {
  statutoryRetainUntil,
  type RetentionCategory,
} from '../common/retention/statutory-retention.js';

/** Invoices and open items are vouchers; orders, quotes and the like are business letters. */
const CATEGORY_BY_DOC_TYPE: Record<LegacyDocumentType, RetentionCategory> = {
  INVOICE: 'BOOKING_VOUCHER',
  CREDIT_MEMO: 'BOOKING_VOUCHER',
  OPEN_ITEM: 'BOOKING_VOUCHER',
  SERVICE_ORDER: 'BUSINESS_LETTER',
  QUOTE: 'BUSINESS_LETTER',
  WARRANTY_CLAIM: 'BUSINESS_LETTER',
  SERVICE_CONTRACT: 'BUSINESS_LETTER',
  TYRE_ORDER: 'BUSINESS_LETTER',
  VEHICLE_HISTORY_SUMMARY: 'BUSINESS_LETTER',
};

/** `retain_until` of an imported document, stored as a UTC calendar day. */
export function legacyRetainUntil(
  docDate: string,
  docType: LegacyDocumentType,
  country: LegalEntityCountry | null,
): Date {
  const day = statutoryRetainUntil(
    docDate,
    CATEGORY_BY_DOC_TYPE[docType],
    country,
  );
  return new Date(`${day}T00:00:00.000Z`);
}
