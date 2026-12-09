import { BadRequestException } from '@nestjs/common';

/** Clock tolerance for `contacted_at` values slightly ahead of the server. */
export const PICKERL_CONTACT_CLOCK_TOLERANCE_MS = 5 * 60 * 1000;
/** How far before the current due month a contact may be back-dated. */
export const PICKERL_CONTACT_MAX_MONTHS_BEFORE_DUE = 12;

const DUE_MONTH_PATTERN = /^(\d{4})-(0[1-9]|1[0-2])$/;

function shiftMonth(dueMonth: string, deltaMonths: number): string {
  const match = DUE_MONTH_PATTERN.exec(dueMonth);
  const index =
    Number(match?.[1]) * 12 + (Number(match?.[2]) - 1) + deltaMonths;
  const year = Math.floor(index / 12);
  return `${year}-${String((index % 12) + 1).padStart(2, '0')}`;
}

/** Start of the month `now` falls in, as `YYYY-MM` (UTC). */
function monthOf(date: Date): string {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

/**
 * Previous due month of a vehicle: the plaketten validity of the
 * second-latest inspection record. `null` when there is no such record
 * (only the current due month is then allowed).
 */
export function resolvePreviousPickerlDueMonth(
  records: ReadonlyArray<{
    inspected_on: Date | string;
    plaketten_valid_until_year: number;
    plaketten_valid_until_month: number;
  }>,
): string | null {
  const ordered = [...records].sort(
    (left, right) =>
      new Date(left.inspected_on).getTime() -
      new Date(right.inspected_on).getTime(),
  );
  const previous = ordered[ordered.length - 2];
  if (!previous) {
    return null;
  }
  return `${previous.plaketten_valid_until_year}-${String(previous.plaketten_valid_until_month).padStart(2, '0')}`;
}

/**
 * Rejects an explicit contact timestamp in the future (beyond clock
 * tolerance) or more than 12 months before the due month. The lower bound is
 * anchored at the earlier of the due month and the current month, so a due
 * month far ahead never makes a recent contact "too old".
 */
export function assertPickerlContactTimestamp(params: {
  contactedAt: Date;
  now: Date;
  currentDueMonth: string | null;
}): void {
  const { contactedAt, now, currentDueMonth } = params;
  if (
    now.getTime() + PICKERL_CONTACT_CLOCK_TOLERANCE_MS <
    contactedAt.getTime()
  ) {
    throw new BadRequestException({
      code: 'PICKERL_CONTACT_IN_FUTURE',
      message: 'The contact time cannot be in the future.',
    });
  }
  if (!currentDueMonth || !DUE_MONTH_PATTERN.test(currentDueMonth)) {
    return;
  }
  const nowMonth = monthOf(now);
  const anchor = currentDueMonth < nowMonth ? currentDueMonth : nowMonth;
  const earliest = shiftMonth(anchor, -PICKERL_CONTACT_MAX_MONTHS_BEFORE_DUE);
  const [year, month] = earliest.split('-').map(Number);
  const earliestStart = new Date(Date.UTC(year, month - 1, 1));
  if (contactedAt.getTime() < earliestStart.getTime()) {
    throw new BadRequestException({
      code: 'PICKERL_CONTACT_TOO_OLD',
      message: 'The contact time is more than 12 months before the due month.',
    });
  }
}

/**
 * An explicit due month must be a real month (01-12) and equal the vehicle's
 * current or previous due month. `null` stays allowed.
 */
export function assertPickerlContactDueMonth(
  dueMonth: string | null,
  currentDueMonth: string | null,
  previousDueMonth: string | null = null,
): void {
  if (dueMonth === null) {
    return;
  }
  const allowed = [currentDueMonth, previousDueMonth].filter(
    (value): value is string => !!value && DUE_MONTH_PATTERN.test(value),
  );
  if (!DUE_MONTH_PATTERN.test(dueMonth) || !allowed.includes(dueMonth)) {
    throw new BadRequestException({
      code: 'PICKERL_DUE_MONTH_INVALID',
      message:
        'The due month must be the vehicle’s current or previous due month.',
    });
  }
}
