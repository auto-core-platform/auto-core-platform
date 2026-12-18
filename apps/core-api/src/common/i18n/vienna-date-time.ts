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
