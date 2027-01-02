const MS_PER_MINUTE = 60_000;

/**
 * Clock times count in whole minutes, like the attendance (AUT-3016): 08:00:28 to 09:00:00 is shown as
 * 08:00 – 09:00 and counts as one hour. Both ends are cut, so entries that follow each other still add up.
 */
export function toWholeMinute(at: Date): Date {
  return new Date(Math.floor(at.getTime() / MS_PER_MINUTE) * MS_PER_MINUTE);
}

/** Duration between two clock times as they are shown; never negative. */
export function clockedMs(startedAt: Date, endedAt: Date): number {
  return Math.max(
    0,
    toWholeMinute(endedAt).getTime() - toWholeMinute(startedAt).getTime(),
  );
}
