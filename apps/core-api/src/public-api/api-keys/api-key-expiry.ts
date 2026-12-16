import { BadRequestException } from '@nestjs/common';

import { isCalendarDateString } from '../../common/validation/calendar-date.js';
import { addCalendarDays } from '../../finance/finance-revenue-report.period.js';
import { viennaMidnightUtc } from '../../finance/receivables/receivables-items.js';

export const API_KEY_DEFAULT_MAX_LIFETIME_DAYS = 365;
const DAY_MS = 86_400_000;

/** Longest key lifetime in days: `API_KEY_MAX_LIFETIME_DAYS`, else 365. */
export function resolveApiKeyMaxLifetimeDays(
  raw: string | undefined = process.env.API_KEY_MAX_LIFETIME_DAYS,
): number {
  const parsed = Number(raw?.trim());
  return Number.isInteger(parsed) && parsed > 0
    ? parsed
    : API_KEY_DEFAULT_MAX_LIFETIME_DAYS;
}

function invalid(code: string, message: string): never {
  throw new BadRequestException({ code, message });
}

/** A plain date means the end of that day in Europe/Vienna (23:59:59.999); a timestamp stays as given. */
function toInstant(value: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return new Date(value);
  }
  if (!isCalendarDateString(value)) {
    invalid('DATE_INVALID', 'expiresAt must be a valid calendar date.');
  }
  return new Date(viennaMidnightUtc(addCalendarDays(value, 1)).getTime() - 1);
}

/** Expiry of a new or renewed key: valid day or timestamp, in the future, at most `maxDays` ahead. */
export function parseApiKeyExpiry(
  value: string | undefined,
  now: Date,
  maxDays: number = resolveApiKeyMaxLifetimeDays(),
): Date | null {
  if (value === undefined) {
    return null;
  }
  const expiresAt = toInstant(value);
  if (Number.isNaN(expiresAt.getTime()) || expiresAt <= now) {
    invalid(
      'API_KEY_EXPIRY_INVALID',
      'expiresAt must be a date in the future.',
    );
  }
  if (expiresAt.getTime() - now.getTime() > maxDays * DAY_MS) {
    invalid(
      'API_KEY_EXPIRY_TOO_LONG',
      `expiresAt must be within ${maxDays} days.`,
    );
  }
  return expiresAt;
}
