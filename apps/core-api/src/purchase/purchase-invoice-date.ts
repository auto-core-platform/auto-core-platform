import { BadRequestException } from '@nestjs/common';
import {
  calendarDateInTimeZone,
  resolveSiteTimeZone,
} from '../sales/helpers/invoice-number.helpers.js';
import type { PrismaService } from '../prisma/prisma.service.js';

export const INVOICE_DATE_OUT_OF_RANGE_CODE =
  'PURCHASE_INVOICE_DATE_OUT_OF_RANGE';

const MAX_YEARS_BACK = 5;
const MAX_YEARS_AHEAD = 1;

function shiftYears(day: string, years: number): string {
  const date = new Date(`${day}T00:00:00.000Z`);
  date.setUTCFullYear(date.getUTCFullYear() + years);
  return date.toISOString().slice(0, 10);
}

/**
 * AUT-3267: a bill date more than 5 years back or 1 year ahead is a typo (2206, 1926, 0026).
 * Both days are `yyyy-MM-dd`; `today` is the calendar day of the active site.
 */
export function assertInvoiceDateInRange(
  invoiceDate: string,
  today: string,
): void {
  if (
    invoiceDate >= shiftYears(today, -MAX_YEARS_BACK) &&
    invoiceDate <= shiftYears(today, MAX_YEARS_AHEAD)
  ) {
    return;
  }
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
