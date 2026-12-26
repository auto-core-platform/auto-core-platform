import type { LeaveCountry } from './hr-leave.entitlement.js';

/** Open leave of one origin year. The oldest lot is used up first. */
export interface LeaveLot {
  originYear: number;
  minutes: number;
}

function sorted(lots: LeaveLot[]): LeaveLot[] {
  return [...lots].sort((a, b) => a.originYear - b.originYear);
}

/** What is left of `lots` after `usedMinutes`, taken from the oldest lot first. */
export function consumeOldestFirst(
  lots: LeaveLot[],
  usedMinutes: number,
): LeaveLot[] {
  let open = usedMinutes;
  return sorted(lots).flatMap((lot) => {
    const taken = Math.min(lot.minutes, Math.max(open, 0));
    open -= taken;
    const minutes = lot.minutes - taken;
    return minutes > 0 ? [{ originYear: lot.originYear, minutes }] : [];
  });
}

/**
 * Spreads `minutes` over the origin years of `lots`, newest first (the oldest leave is the one already used).
 * Whatever exceeds them is booked on `restYear`.
 */
export function spreadNewestFirst(
  lots: LeaveLot[],
  minutes: number,
  restYear: number,
): LeaveLot[] {
  const byYear = new Map<number, number>();
  let open = Math.max(minutes, 0);
  for (const lot of sorted(lots).reverse()) {
    const part = Math.min(lot.minutes, open);
    if (part > 0) byYear.set(lot.originYear, part);
    open -= part;
  }
  if (open > 0) byYear.set(restYear, (byYear.get(restYear) ?? 0) + open);
  return sorted(
    [...byYear].map(([originYear, value]) => ({ originYear, minutes: value })),
  );
}

/** `lots` less the struck minutes of each origin year. */
export function withoutStruck(
  lots: LeaveLot[],
  struck: LeaveLot[],
): LeaveLot[] {
  const gone = mergeLots(struck);
  return lots.flatMap((lot) => {
    const taken =
      gone.find((entry) => entry.originYear === lot.originYear)?.minutes ?? 0;
    return lot.minutes > taken
      ? [{ originYear: lot.originYear, minutes: lot.minutes - taken }]
      : [];
  });
}

/** One lot per origin year. */
export function mergeLots(lots: LeaveLot[]): LeaveLot[] {
  const byYear = new Map<number, number>();
  for (const lot of lots) {
    byYear.set(lot.originYear, (byYear.get(lot.originYear) ?? 0) + lot.minutes);
  }
  return sorted(
    [...byYear].map(([originYear, minutes]) => ({ originYear, minutes })),
  );
}

/** The lots of one balance year: carried leave (less strikes) and that year's own allowance. */
export function balanceYearLots(input: {
  year: number;
  allowanceMinutes: number;
  carryoverMinutes: number;
  /** Origin years stored by the carry-over; empty for a hand-entered carryover. */
  storedLots: LeaveLot[];
  struck: LeaveLot[];
}): LeaveLot[] {
  const { year, storedLots, struck } = input;
  // The carried lots always add up to the stored carryover, which is already net of strikes.
  const carried = spreadNewestFirst(
    withoutStruck(storedLots, struck),
    input.carryoverMinutes,
    year - 1,
  );
  return [
    ...carried,
    { originYear: year, minutes: input.allowanceMinutes },
  ].filter((lot) => lot.minutes > 0);
}

/**
 * Earliest day leave of `originYear` may lapse. AT (UrlG § 4 Abs 5): two years after the leave year; DE (BUrlG
 * § 7 Abs 3): 31 March of the following year. A hint only: nothing lapses by itself.
 */
export function leaveExpiryDate(
  originYear: number,
  country: LeaveCountry,
): string {
  return country === 'AT'
    ? `${originYear + 2}-12-31`
    : `${originYear + 1}-03-31`;
}

/** True from six months before the expiry date on. */
export function isExpiringSoon(expiresOn: string, today: string): boolean {
  const [year, month] = expiresOn.split('-').map(Number);
  // Both expiry dates are month ends: six months earlier is the end of the month six before.
  const from = new Date(Date.UTC(year, month - 6, 0))
    .toISOString()
    .slice(0, 10);
  return today >= from;
}
