const VIENNA = 'Europe/Vienna';

const dayFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: VIENNA,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** The Vienna calendar day `offsetDays` away from `now`, as `YYYY-MM-DD`. */
export function viennaDate(offsetDays: number, now = new Date()): string {
  const [y, m, d] = dayFormat.format(now).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + offsetDays))
    .toISOString()
    .slice(0, 10);
}

function viennaOffsetMinutes(instant: Date): number {
  const name = new Intl.DateTimeFormat('en-US', {
    timeZone: VIENNA,
    timeZoneName: 'longOffset',
  })
    .formatToParts(instant)
    .find((part) => part.type === 'timeZoneName')?.value;
  const match = /GMT([+-])(\d{2}):(\d{2})/.exec(name ?? '');
  if (!match) return 0;
  const minutes = Number(match[2]) * 60 + Number(match[3]);
  return match[1] === '-' ? -minutes : minutes;
}

/** The UTC instant of `hour:minute` Vienna wall-clock time, `offsetDays` away from `now`. */
export function viennaDateTime(
  offsetDays: number,
  hour: number,
  minute = 0,
  now = new Date(),
): Date {
  const day = viennaDate(offsetDays, now);
  const asUtc = new Date(
    `${day}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00.000Z`,
  );
  return new Date(asUtc.getTime() - viennaOffsetMinutes(asUtc) * 60_000);
}

/** A `@db.Date` value for the Vienna calendar day `offsetDays` away from `now`. */
export function viennaDay(offsetDays: number, now = new Date()): Date {
  return new Date(`${viennaDate(offsetDays, now)}T00:00:00.000Z`);
}

/**
 * The invoice date (noon UTC of a Vienna day) that makes an invoice with `paymentDays` payment
 * term `overdueDays` days overdue today. Finalize dates invoices today (AUT-3315), so the seed
 * writes this day onto the issued invoice; its due date is invoice date + payment days.
 */
export function overdueInvoiceDate(
  paymentDays: number,
  overdueDays: number,
  now = new Date(),
): Date {
  return new Date(
    `${viennaDate(-(paymentDays + overdueDays), now)}T12:00:00.000Z`,
  );
}

function isWeekend(offsetDays: number, now: Date): boolean {
  return [0, 6].includes(viennaDay(offsetDays, now).getUTCDay());
}

/**
 * Day offsets `from`/`to` of `weekdays` Mon–Fri days, starting at the first weekday on or after
 * `startOffset`. A leave range built from it always holds working days, whatever weekday the seed
 * runs on (leave without chargeable minutes is rejected with `LEAVE_NO_WORKDAYS`).
 */
export function weekdayRange(
  startOffset: number,
  weekdays: number,
  now = new Date(),
): { from: number; to: number } {
  let from = startOffset;
  while (isWeekend(from, now)) from += 1;
  let to = from;
  for (let counted = 1; counted < weekdays; counted += 1) {
    to += 1;
    while (isWeekend(to, now)) to += 1;
  }
  return { from, to };
}

/**
 * Day offset of the next `hour:00` Vienna slot that has not started yet: today while it is
 * still ahead, otherwise the next weekday. A seeded booking never starts in the past (AUT-2274).
 */
export function upcomingSlotDay(hour: number, now = new Date()): number {
  if (viennaDateTime(0, hour, 0, now).getTime() > now.getTime()) return 0;
  let day = 1;
  while (isWeekend(day, now)) day += 1;
  return day;
}

const TWO_HOURS_MS = 2 * 60 * 60_000;
const FIVE_MINUTES_MS = 5 * 60_000;

/**
 * The instant for a seeded punch, never later than `now`. Past days keep their wall-clock time.
 * Today's punch is pulled back to `now - 2h` when the planned time is not yet reached; if that
 * lands before 00:05 Vienna time of today, the punch is omitted (`null`) instead of leaking into
 * yesterday or the future.
 */
export function seedPunchInstant(
  offsetDays: number,
  hour: number,
  minute = 0,
  now = new Date(),
): Date | null {
  const planned = viennaDateTime(offsetDays, hour, minute, now);
  if (offsetDays < 0) return planned;
  const latest = new Date(now.getTime() - TWO_HOURS_MS);
  const instant = planned.getTime() <= latest.getTime() ? planned : latest;
  const earliest = viennaDateTime(0, 0, 0, now).getTime() + FIVE_MINUTES_MS;
  return instant.getTime() < earliest ? null : instant;
}
