/** Snapshot-derived wording and formatting of invoices and credit notes. */
import {
  buildRecipientName,
  type SalutationLanguage,
} from '../customer/customer-salutation.js';
import {
  createDocumentNumberFormatter,
  type DocumentNumberFormatter,
} from '../common/format/document-number-format.js';
import { readDocumentSnapshotLocaleFields } from '../common/i18n/document-snapshot-locale.js';
import {
  DEFAULT_DISPLAY_LANGUAGE,
  formatLocaleForDisplayLanguage,
} from '../common/i18n/display-language.js';
import { createPdfTranslator } from '../common/i18n/pdf-i18n.js';
import type { InvoiceSnapshot } from './invoice-snapshot.js';

export type FormatDate = (value: string | Date) => string;

export const isDachRechnungSnapshot = (snapshot: InvoiceSnapshot): boolean =>
  (snapshot.schema_version === 2 || snapshot.schema_version === 3) &&
  snapshot.seller !== undefined;

export const isCreditNoteSnapshot = (snapshot: InvoiceSnapshot): boolean =>
  snapshot.document_kind === 'CREDIT_NOTE';

/**
 * Title of a document frozen before localisation. Frozen snapshots without a
 * current translation bundle keep their historical German wording, so the literals come from the
 * German default bundle and a frozen credit_title still wins, exactly as before localisation.
 */
export const resolveLegacyDocumentTitle = (
  snapshot: InvoiceSnapshot,
): string => {
  const t = createPdfTranslator(DEFAULT_DISPLAY_LANGUAGE);
  if (isCreditNoteSnapshot(snapshot)) {
    return snapshot.credit_title ?? t('invoice.creditTitle');
  }
  if (isDachRechnungSnapshot(snapshot)) {
    return t('invoice.title');
  }
  return t('invoice.legacyTitle');
};

/**
 * Numbers are formatted with the frozen regional settings of the snapshot: Austrian separators
 * in either language, matching the contract in docs/internal/02-Feature-Specs/Platform/i18n-de-en.md.
 * Snapshots frozen before the locale fields were stored fall back to the language of the labels.
 */
export const createInvoicePdfNumberFormatter = (
  snapshot: InvoiceSnapshot,
): DocumentNumberFormatter => {
  const frozen = readDocumentSnapshotLocaleFields(snapshot);
  if (frozen) {
    return createDocumentNumberFormatter(
      frozen.format_locale,
      snapshot.currency,
    );
  }
  const language = isDachRechnungSnapshot(snapshot) ? 'de' : 'en';
  return createDocumentNumberFormatter(
    formatLocaleForDisplayLanguage(language),
    snapshot.currency,
  );
};

export const buildOrderingCustomerName = (
  customer: NonNullable<InvoiceSnapshot['ordering_customer']>,
): string =>
  customer.type === 'COMPANY'
    ? (customer.company_name ?? `${customer.first_name} ${customer.last_name}`)
    : `${customer.first_name} ${customer.last_name}`;

export const buildCustomerName = (
  snapshot: InvoiceSnapshot,
  language: SalutationLanguage = isDachRechnungSnapshot(snapshot) ? 'de' : 'en',
): string => buildRecipientName(snapshot.customer, language);
