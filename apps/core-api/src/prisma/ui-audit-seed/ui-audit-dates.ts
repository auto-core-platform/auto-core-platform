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
