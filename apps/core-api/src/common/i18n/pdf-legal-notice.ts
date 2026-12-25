import type { DisplayLanguage } from './display-language.js';
import { createPdfTranslator } from './pdf-i18n.js';

/** The notice that a non-German document prints: the German version is authoritative. */
export function authoritativeGermanNoticeText(
  documentLocale: DisplayLanguage,
): string | null {
  return documentLocale === 'de'
    ? null
    : createPdfTranslator(documentLocale)('legal.authoritativeGermanNotice');
}
