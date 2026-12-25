import type { EscapeHtml } from '../pdf/pdf-layout.js';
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

export function buildAuthoritativeGermanLegalNoticeHtml(
  documentLocale: DisplayLanguage,
  escapeHtml: EscapeHtml = (value) => String(value),
): string {
  const notice = authoritativeGermanNoticeText(documentLocale);
  if (notice === null) {
    return '';
  }
  const text = escapeHtml(notice);
  return `<div class="legal-notice" style="margin: 16px 0; padding: 12px; border: 1px solid #e5e7eb; font-size: 10px; color: #374151;">${text}</div>`;
}
