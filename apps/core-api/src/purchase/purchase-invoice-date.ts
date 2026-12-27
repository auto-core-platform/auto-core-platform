import { BadRequestException } from '@nestjs/common';
import { isDayOutOfRange } from '../common/utils/date-plausibility.js';
import {
  calendarDateInTimeZone,
  resolveSiteTimeZone,
} from '../sales/helpers/invoice-number.helpers.js';
import type { PrismaService } from '../prisma/prisma.service.js';

export const INVOICE_DATE_OUT_OF_RANGE_CODE =
  'PURCHASE_INVOICE_DATE_OUT_OF_RANGE';

/**
 * AUT-3267: a bill date more than 5 years back or 1 year ahead is a typo (2206, 1926, 0026).
 * Both days are `yyyy-MM-dd`; `today` is the calendar day of the active site.
 */
export function assertInvoiceDateInRange(
  invoiceDate: string,
  today: string,
): void {
  if (!isDayOutOfRange(invoiceDate, today)) return;
  throw new BadRequestException({
    code: INVOICE_DATE_OUT_OF_RANGE_CODE,
    field_issues: [
      { field: 'invoiceDate', code: INVOICE_DATE_OUT_OF_RANGE_CODE },
    ],
    message:
      'The bill date must be at most 5 years in the past and 1 year in the future.',
  });
}

/** Range check of the bill date against today in the site time zone. */
export async function assertInvoiceDateInRangeForSite(
  prisma: Pick<PrismaService, 'site'>,
  tenantId: string,
  siteId: string,
  invoiceDate: string,
): Promise<void> {
  const timeZone = await resolveSiteTimeZone(prisma, tenantId, siteId);
  assertInvoiceDateInRange(
    invoiceDate,
    calendarDateInTimeZone(new Date(), timeZone),
  );
}
