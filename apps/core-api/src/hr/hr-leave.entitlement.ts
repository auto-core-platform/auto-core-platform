import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';

/** Leave law of the legal entity: UrlG (AT) or BUrlG (DE). */
export type LeaveCountry = 'AT' | 'DE';

/** An employee has no legal entity of its own: the one of the MAIN site applies (like the HR timezone). */
export async function loadLeaveCountry(
  db: Prisma.TransactionClient | PrismaService,
  tenantId: string,
): Promise<LeaveCountry> {
  const site = await db.site.findFirst({
    where: { tenant_id: tenantId, code: 'MAIN', is_active: true },
    select: { legal_entity: { select: { country_iso: true } } },
  });
  return site?.legal_entity?.country_iso ?? 'AT';
}

/**
 * Twelfths of the annual allowance for `year`: 0 before the hire year, 12 after it. In the hire year the six
 * month waiting period is met by a hire up to 1 July (AT) or 30 June (DE): full allowance. A later hire gets
 * one twelfth per started month (AT) or per full month (DE).
 */
export function leaveEntitlementMonths(
  hiredOn: Date | null | undefined,
  year: number,
  country: LeaveCountry,
): number {
  if (!hiredOn) return 12;
  const hireYear = hiredOn.getUTCFullYear();
  if (year !== hireYear) return year < hireYear ? 0 : 12;
  const month = hiredOn.getUTCMonth();
  const firstOfMonth = hiredOn.getUTCDate() === 1;
  const lastFullDate =
    country === 'AT' ? Date.UTC(year, 6, 1) : Date.UTC(year, 5, 30);
  if (hiredOn.getTime() <= lastFullDate) return 12;
  if (country === 'AT') return 12 - month;
  return firstOfMonth ? 12 - month : 11 - month;
}

/** Same day `months` later, clamped to the end of a shorter month. */
function addMonths(date: Date, months: number): Date {
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth() + months;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month, Math.min(date.getUTCDate(), lastDay)));
}

/**
 * Leave minutes earned by `startOn` during the first six months of employment (AT: per started month, DE: per
 * full month), or null after them.
 */
export function accruedLeaveMinutes(
  annualMinutes: number,
  hiredOn: Date | null | undefined,
  startOn: Date,
  country: LeaveCountry,
): number | null {
  if (!hiredOn || startOn < hiredOn || startOn >= addMonths(hiredOn, 6)) {
    return null;
  }
  let fullMonths = 0;
  while (addMonths(hiredOn, fullMonths + 1) <= startOn) fullMonths += 1;
  const months = country === 'AT' ? fullMonths + 1 : fullMonths;
  return Math.round((annualMinutes * months) / 12);
}

/** Calendar year that holds the larger part of the 26th year of service. */
export function extraLeaveFromYear(serviceFrom: Date): number {
  const start = addMonths(serviceFrom, 25 * 12);
  const end = addMonths(serviceFrom, 26 * 12);
  const year = start.getUTCFullYear();
  const newYear = Date.UTC(year + 1, 0, 1);
  const inFirstYear = newYear - start.getTime();
  return inFirstYear >= end.getTime() - newYear ? year : year + 1;
}

/**
 * AT: 36 instead of 30 Werktage (six weeks) after 25 years of service. Returns the annual minutes to suggest,
 * or null when nothing is due; a higher or equal allowance entered by hand is never touched.
 */
export function suggestedLeaveRaiseMinutes(input: {
  country: LeaveCountry;
  serviceFrom: Date | null;
  year: number;
  weeklyMinutes: number;
  annualMinutes: number;
}): number | null {
  const { country, serviceFrom, year, weeklyMinutes, annualMinutes } = input;
  if (country !== 'AT' || !serviceFrom || weeklyMinutes <= 0) return null;
  if (year < extraLeaveFromYear(serviceFrom)) return null;
  const target = 6 * weeklyMinutes;
  // One minute of rounding drift from a days-based entry is no reason to suggest.
  return annualMinutes < target - 1 ? target : null;
}
