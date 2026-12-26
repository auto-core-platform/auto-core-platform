import type { TFunction } from 'i18next';
import { findCountryPack } from '../common/country-pack/country-pack.registry.js';
import { createPdfTranslator } from '../common/i18n/pdf-i18n.js';
import type { DisplayLanguage } from '../common/i18n/display-language.js';
import { resolveInvoicePdfLayoutContext } from './invoice-pdf-layout-context.js';
import {
  isCreditNoteSnapshot,
  isDachRechnungSnapshot,
  resolveLegacyDocumentTitle,
} from './invoice-pdf.content.js';
import type { InvoiceSnapshot } from './invoice-snapshot.js';

/** Labels of one invoice or credit note, fixed by what the snapshot froze. */
export type InvoicePdfCopy = {
  locale: DisplayLanguage;
  t: TFunction;
  title: string;
  vatIdLabel: string;
  /** The German legal notice of translated documents; null on German ones. */
  legalNotice: string | null;
};

/** Wording of pre-localisation invoices without seller data (schema 1). */
const SCHEMA_ONE_WORDING: Record<string, string> = {
  'invoice.recipientLabel': 'Bill to',
  'invoice.invoiceNumberLabel': 'Invoice Number',
  'invoice.invoiceDateLabel': 'Date',
  'invoice.dueDateLabel': 'Due Date',
  'invoice.unitPriceHeader': 'Unit Price',
  'invoice.taxLabel': 'Tax',
  'invoice.vatIdLabel': 'VAT ID',
};

function creditTitleKey(snapshot: InvoiceSnapshot): string {
  if (snapshot.reversed_credit_note) return 'invoice.creditReversalTitle';
  return snapshot.credit_title === 'Rechnungskorrektur – Altteilrückgabe'
    ? 'invoice.creditAltteilReturnTitle'
    : 'invoice.creditTitle';
}

/** AUT-3338: a down payment on a margin car is no tax invoice and is not called one. */
function invoiceTitle(snapshot: InvoiceSnapshot, t: TFunction): string {
  if (!snapshot.down_payment) return t('invoice.title');
  return t(
    snapshot.tax_mode === 'MARGIN_SCHEME'
      ? 'invoice.downPaymentMarginTitle'
      : 'invoice.downPaymentTitle',
  );
}

function localizedCopy(
  snapshot: InvoiceSnapshot,
  locale: DisplayLanguage,
  t: TFunction,
): InvoicePdfCopy {
  const vatKey =
    findCountryPack(snapshot.seller?.country_iso)?.vatIdLabelKey ??
    'invoice.vatIdLabel';
  return {
    locale,
    t,
    title: isCreditNoteSnapshot(snapshot)
      ? t(creditTitleKey(snapshot))
      : invoiceTitle(snapshot, t),
    vatIdLabel: t(vatKey),
    legalNotice: locale === 'de' ? null : t('legal.authoritativeGermanNotice'),
  };
}

/** Frozen snapshots without a translation bundle keep their historical wording. */
function frozenCopy(snapshot: InvoiceSnapshot): InvoicePdfCopy {
  const dach = isDachRechnungSnapshot(snapshot);
  const locale: DisplayLanguage = dach ? 'de' : 'en';
  const bundle = createPdfTranslator(locale);
  const t = (
    dach
      ? bundle
      : (key: string, values?: Record<string, unknown>) =>
          SCHEMA_ONE_WORDING[key] ?? bundle(key, values)
  ) as TFunction;
  return {
    locale,
    t,
    title: resolveLegacyDocumentTitle(snapshot),
    vatIdLabel: dach
      ? (findCountryPack(snapshot.seller?.country_iso)?.vatIdLabel ??
        'USt-IdNr.')
      : 'VAT ID',
    legalNotice: null,
  };
}

export function resolveInvoicePdfCopy(
  snapshot: InvoiceSnapshot,
): InvoicePdfCopy {
  const context = resolveInvoicePdfLayoutContext(snapshot);
  return context
    ? localizedCopy(snapshot, context.locale, context.t)
    : frozenCopy(snapshot);
}
