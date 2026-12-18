const VIENNA_DATE_TIME = new Intl.DateTimeFormat('de-AT', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'Europe/Vienna',
});

/** `TT.MM.JJJJ, HH:mm` in Europe/Vienna, always with a four-digit year. */
export function formatViennaDateTime(value: Date): string {
  return VIENNA_DATE_TIME.format(value);
}
