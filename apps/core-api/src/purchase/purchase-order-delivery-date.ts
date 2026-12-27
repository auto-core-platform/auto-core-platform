import { BadRequestException } from '@nestjs/common';
import {
  calendarDateInTimeZone,
  resolveSiteTimeZone,
} from '../sales/helpers/invoice-number.helpers.js';
import type { PrismaService } from '../prisma/prisma.service.js';

export const DELIVERY_BEFORE_ORDER_DATE_CODE =
  'PURCHASE_DELIVERY_BEFORE_ORDER_DATE';
export const DELIVERY_TOO_FAR_AHEAD_CODE = 'PURCHASE_DELIVERY_TOO_FAR_AHEAD';

/** Only for comparing `yyyy-MM-dd` text, so a 29 February needs no special case. */
function oneYearAfter(day: string): string {
  return `${Number(day.slice(0, 4)) + 1}${day.slice(4)}`;
}

function refuse(code: string, message: string): never {
  throw new BadRequestException({
    code,
    field_issues: [{ field: 'expectedDeliveryDate', code }],
    message,
  });
}

/**
 * AUT-3305: a delivery day before the order date or more than a year ahead is usually a typo. It is stored only when
 * the caller confirms it. All days are `yyyy-MM-dd`.
 */
export function assertDeliveryDayPlausible(
  day: string,
  orderDay: string,
  today: string,
): void {
  if (day < orderDay) {
    refuse(
      DELIVERY_BEFORE_ORDER_DATE_CODE,
      'The delivery date is before the order date.',
    );
  }
  if (day > oneYearAfter(today)) {
    refuse(
      DELIVERY_TOO_FAR_AHEAD_CODE,
      'The delivery date is more than one year ahead.',
    );
  }
}

/** The check against the order's creation day and today, both in the time zone of the order's site. */
export async function assertDeliveryDayPlausibleForOrder(
  prisma: Pick<PrismaService, 'site'>,
  tenantId: string,
  order: { site_id: string | null; createdAt: Date },
  day: string,
): Promise<void> {
  const timeZone = await resolveSiteTimeZone(prisma, tenantId, order.site_id);
  assertDeliveryDayPlausible(
    day,
    calendarDateInTimeZone(order.createdAt, timeZone),
    calendarDateInTimeZone(new Date(), timeZone),
  );
}
