/**
 * AUT-3267/AUT-3328: one plausibility range for typed document dates. All days are
 * `yyyy-MM-dd` text and `today` is the calendar day of the site.
 */
const MAX_YEARS_BACK = 5;
const MAX_YEARS_AHEAD = 1;

/** Only for comparing `yyyy-MM-dd` text, so a 29 February needs no special case. */
export function shiftYears(day: string, years: number): string {
  return `${Number(day.slice(0, 4)) + years}${day.slice(4)}`;
}

/** More than 5 years back or 1 year ahead is a typo (2126, 1926, 0026). */
export function isDayOutOfRange(day: string, today: string): boolean {
  return (
    day < shiftYears(today, -MAX_YEARS_BACK) ||
    day > shiftYears(today, MAX_YEARS_AHEAD)
  );
}
