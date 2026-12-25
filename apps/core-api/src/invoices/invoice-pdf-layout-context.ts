import type { TFunction } from 'i18next';
import type { DisplayLanguage } from '../common/i18n/display-language.js';
import { createPdfTranslator } from '../common/i18n/pdf-i18n.js';
import { resolveLocalizedDocumentLocale } from '../common/i18n/pdf-resource-bundle.js';
import type { InvoiceSnapshot } from './invoice-snapshot.js';

export type LocalizedInvoicePdfContext = {
  locale: DisplayLanguage;
  t: TFunction;
};

export function resolveInvoicePdfLayoutContext(
  snapshot: InvoiceSnapshot,
): LocalizedInvoicePdfContext | null {
  const locale = resolveLocalizedDocumentLocale(snapshot);
  if (!locale) {
    return null;
  }
  return {
    locale,
    t: createPdfTranslator(locale),
  };
}
