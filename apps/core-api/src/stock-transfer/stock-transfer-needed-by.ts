import { BadRequestException } from '@nestjs/common';
import { formatLocalDate } from '../workshop/workshop-planner.time.js';

const DEFAULT_SITE_TIME_ZONE = 'Europe/Vienna';

/**
 * AUT-2687: a new transfer cannot be needed before today (calendar day in the
 * site's time zone). Existing transfers keep a past value; this only runs on
 * create, the one place `neededBy` is written.
 */
export function assertNeededByNotPast(
  neededBy: string | undefined,
  siteTimeZone: string | null | undefined,
  now: Date = new Date(),
): void {
  if (!neededBy) return;
  const today = formatLocalDate(now, siteTimeZone || DEFAULT_SITE_TIME_ZONE);
  if (neededBy < today) {
    throw new BadRequestException({
      code: 'STOCK_TRANSFER_NEEDED_BY_IN_PAST',
      message: 'neededBy must not be before today.',
    });
  }
}
