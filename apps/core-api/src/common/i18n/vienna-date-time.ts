import type { DisplayLanguage } from './display-language.js';
import { formatLocaleForDisplayLanguage } from './display-language.js';

function viennaFormat(locale: string): Intl.DateTimeFormat {
  return new Intl.DateTimeFormat(locale, {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: 'Europe/Vienna',
  });
}

const FORMATS: Record<DisplayLanguage, Intl.DateTimeFormat> = {
  de: viennaFormat(formatLocaleForDisplayLanguage('de')),
  en: viennaFormat(formatLocaleForDisplayLanguage('en')),
};

/** `TT.MM.JJJJ, HH:mm` (de) or the English form (`dd/mm/yyyy, HH:mm`) in Europe/Vienna, always with a four-digit year. */
export function formatViennaDateTime(
  value: Date,
  language: DisplayLanguage = 'de',
): string {
  return FORMATS[language].format(value);
}

/** Reports convert one day per part, and building a formatter costs far more than using it. */
const DAY_FORMATS = new Map<string, Intl.DateTimeFormat>();

/**
 * The calendar day (`YYYY-MM-DD`) of an instant in the site time zone. The UTC day is still yesterday for the first
 * one or two hours after local midnight.
 */
export function siteDay(instant: Date, timeZone = 'Europe/Vienna'): string {
  let format = DAY_FORMATS.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    DAY_FORMATS.set(timeZone, format);
  }
  return format.format(instant);
}

/** `siteDay` as the UTC midnight a `@db.Date` column stores. */
export function siteDayDate(instant: Date): Date {
  return new Date(`${siteDay(instant)}T00:00:00.000Z`);
}
