import { formatVehicleHeading } from '../vehicle/vehicle-incomplete.util.js';
import {
  buildRecipientName,
  type SalutationLanguage,
} from '../customer/customer-salutation.js';
import {
  buildBasePdfStyles,
  buildPdfFooterTemplate,
  resolvePdfFooterDocumentLocale,
  type EscapeHtml,
} from '../common/pdf/pdf-layout.js';
import {
  createDocumentNumberFormatter,
  type DocumentNumberFormatter,
} from '../common/format/document-number-format.js';
import { formatAddressCountry } from './format-address-country.js';
import { readDocumentSnapshotLocaleFields } from '../common/i18n/document-snapshot-locale.js';
import {
  DEFAULT_DISPLAY_LANGUAGE,
  formatLocaleForDisplayLanguage,
} from '../common/i18n/display-language.js';
import { createPdfTranslator } from '../common/i18n/pdf-i18n.js';
import {
  FOOTER_DECORATIVE_WIDTH_MM,
  HEADER_DECORATIVE_MAX_LINES,
  HEADER_DECORATIVE_WIDTH_MM,
  FOOTER_DECORATIVE_MAX_LINES,
  wrapAndEllipsizeDecorativeText,
} from '../document-branding/decorative-text-layout.js';
import { findCountryPack } from '../common/country-pack/country-pack.registry.js';
import {
  amountDueAfterOffset,
  type InvoiceSnapshot,
} from './invoice-snapshot.js';
import type { InvoiceSnapshotV2Seller } from './invoice-snapshot-v2.js';
import { resolveMarginSchemeLegalNote } from './margin-scheme-legal-notes.js';

export {
  MARGIN_SCHEME_LEGAL_NOTES,
  resolveMarginSchemeLegalNote,
} from './margin-scheme-legal-notes.js';

export type { EscapeHtml };
export type FormatDate = (value: string | Date) => string;

export const isDachRechnungSnapshot = (snapshot: InvoiceSnapshot): boolean =>
  snapshot.schema_version === 2 && snapshot.seller !== undefined;

export const isCreditNoteSnapshot = (snapshot: InvoiceSnapshot): boolean =>
  snapshot.document_kind === 'CREDIT_NOTE';

/**
 * Title of a document rendered on the legacy (pre-localisation) layout. Frozen snapshots without a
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

const buildAddressLine = (
  street: string | null | undefined,
  line2: string | null | undefined,
  zip: string | null | undefined,
  city: string | null | undefined,
  escapeHtml: EscapeHtml,
): string => {
  const cityLine = [zip, city].filter(Boolean).join(' ');
  return `
    ${street ? `<div>${escapeHtml(street)}</div>` : ''}
    ${line2 ? `<div>${escapeHtml(line2)}</div>` : ''}
    ${cityLine ? `<div>${escapeHtml(cityLine)}</div>` : ''}
  `;
};

const buildSellerTaxLines = (
  seller: InvoiceSnapshotV2Seller,
  escapeHtml: EscapeHtml,
): string => {
  const lines: string[] = [];

  const vatLabel =
    findCountryPack(seller.country_iso)?.vatIdLabel ?? 'USt-IdNr.';
  if (seller.vat_id) {
    lines.push(`${vatLabel}: ${escapeHtml(seller.vat_id)}`);
  }
  if (seller.tax_number) {
    lines.push(`Steuernummer: ${escapeHtml(seller.tax_number)}`);
  }

  return lines.map((line) => `<div>${line}</div>`).join('');
};

const buildSellerBankLines = (
  seller: InvoiceSnapshotV2Seller,
  escapeHtml: EscapeHtml,
): string => {
  const lines: string[] = [];
  if (seller.bank_name) {
    lines.push(escapeHtml(seller.bank_name));
  }
  if (seller.iban) {
    lines.push(`IBAN: ${escapeHtml(seller.iban)}`);
  }
  if (seller.bic) {
    lines.push(`BIC: ${escapeHtml(seller.bic)}`);
  }
  return lines.map((line) => `<div>${line}</div>`).join('');
};

const buildSellerCorporateLines = (
  seller: InvoiceSnapshotV2Seller,
  escapeHtml: EscapeHtml,
): string => {
  const lines: string[] = [];
  if (seller.registration_court && seller.registration_number) {
    lines.push(
      `${escapeHtml(seller.registration_court)}, ${escapeHtml(seller.registration_number)}`,
    );
  } else if (seller.registration_number) {
    lines.push(escapeHtml(seller.registration_number));
  }
  if (seller.representatives) {
    lines.push(escapeHtml(seller.representatives));
  }
  if (seller.email) {
    lines.push(escapeHtml(seller.email));
  }
  if (seller.phone) {
    lines.push(escapeHtml(seller.phone));
  }
  return lines.map((line) => `<div>${line}</div>`).join('');
};

const buildSupplyDateLabel = (
  snapshot: InvoiceSnapshot,
  formatDate: FormatDate,
): string => {
  const from = snapshot.supply_date_from;
  const to = snapshot.supply_date_to ?? from;
  if (!from) {
    return '';
  }

  const fromLabel = formatDate(`${from}T00:00:00.000Z`);
  if (!to || from === to) {
    return `<div><strong>Leistungsdatum:</strong> ${fromLabel}</div>`;
  }

  const toLabel = formatDate(`${to}T00:00:00.000Z`);
  return `<div><strong>Leistungszeitraum:</strong> ${fromLabel} – ${toLabel}</div>`;
};

const buildLineDiscountLabel = (
  item: InvoiceSnapshot['items'][number],
  numbers: DocumentNumberFormatter,
): string | null => {
  if (!item.line_discount_type || !item.line_discount_value) {
    return null;
  }

  if (item.line_discount_type === 'PERCENTAGE') {
    return `Rabatt ${numbers.formatRate(item.line_discount_value)}%`;
  }

  return `Rabatt ${numbers.formatAmount(item.line_discount_value)}`;
};

export const buildInvoiceTaxBreakdownSection = (
  snapshot: InvoiceSnapshot,
  escapeHtml: EscapeHtml,
): string => {
  if (
    snapshot.tax_mode === 'MARGIN_SCHEME' ||
    !isDachRechnungSnapshot(snapshot) ||
    !snapshot.tax_breakdown?.length
  ) {
    return '';
  }

  const numbers = createInvoicePdfNumberFormatter(snapshot);
  const rows = snapshot.tax_breakdown
    .map(
      (bucket) => `
      <div class="total-row tax-rate-row">
        <span>${escapeHtml(
          `${numbers.formatRate(bucket.rate)} % USt (Netto ${numbers.formatAmount(bucket.net)})`,
        )}:</span>
        <span>${escapeHtml(numbers.formatAmount(bucket.tax))}</span>
      </div>
    `,
    )
    .join('');

  return `
    <div class="tax-breakdown">
      <div class="section-title">Umsatzsteuer-Aufschlüsselung</div>
      ${rows}
    </div>
  `;
};

export const buildInvoiceDocumentStyles = (
  branded = false,
  fontFaceCss = '',
  snapshot?: InvoiceSnapshot,
): string => `
  ${buildBasePdfStyles()}
  ${fontFaceCss}

  ${
    branded
      ? `
    body { font-family: 'ACP Sans', sans-serif; }
    h1, .section-title { color: ${snapshot?.branding?.tokens.primary_color ?? '#111827'}; }
  `
      : ''
  }

  h1 { font-size: 22px; margin: 0; letter-spacing: 0.2px; }

  .header { display: flex; justify-content: space-between; align-items: baseline; margin-bottom: 24px; }
  .header .muted { color: #6b7280; font-size: 12px; }

  table { margin: 18px 0; table-layout: fixed; }
  th {
    padding: 10px 8px;
    font-size: 11px;
    font-weight: 700;
    color: #374151;
    background: #f9fafb;
  }
  td { padding: 10px 8px; vertical-align: top; word-break: break-word; }

  .totals { margin-left: auto; width: 260px; break-inside: avoid; }
  .tax-breakdown { margin-left: auto; width: 260px; break-inside: avoid; margin-bottom: 8px; }
  .tax-breakdown .section-title { font-size: 11px; margin-bottom: 6px; }
  .total-row { display: flex; justify-content: space-between; padding: 4px 0; }
  .total-row.grand { font-weight: 800; font-size: 13px; border-top: 1px solid #d1d5db; margin-top: 8px; padding-top: 10px; }

  .notes-container { break-inside: avoid; white-space: pre-wrap; margin-top: 26px; }
  .legal-line { margin-top: 24px; font-size: 10px; color: #374151; }
`;

export const buildInvoiceHeader = (
  invoiceNumber: string,
  escapeHtml: EscapeHtml,
  snapshot: InvoiceSnapshot,
): string => {
  const title = resolveLegacyDocumentTitle(snapshot);
  const original = isCreditNoteSnapshot(snapshot)
    ? snapshot.original_document?.number
    : undefined;
  const subline = original
    ? `${invoiceNumber} · ${createPdfTranslator(DEFAULT_DISPLAY_LANGUAGE)('invoice.creditAgainst', { number: original })}`
    : invoiceNumber;

  return `
  <div class="header">
    <h1>${escapeHtml(title)}</h1>
    <div class="muted">${escapeHtml(subline)}</div>
  </div>
`;
};

export const buildCreditNoteOriginalReferenceSection = (
  snapshot: InvoiceSnapshot,
  escapeHtml: EscapeHtml,
  formatDate: FormatDate,
): string => {
  if (!isCreditNoteSnapshot(snapshot) || !snapshot.original_document) {
    return '';
  }

  const original = snapshot.original_document;
  const originalDate = formatDate(`${original.date}T00:00:00.000Z`);
  // AUT-2954: a "Storno der Gutschrift" also names the credit note it reverses.
  const reversed = snapshot.reversed_credit_note;
  const reversedLine = reversed
    ? `<div><strong>${escapeHtml(createPdfTranslator(DEFAULT_DISPLAY_LANGUAGE)('invoice.reversedCreditNoteLabel'))}:</strong> ${escapeHtml(`${reversed.number} (${formatDate(`${reversed.date}T00:00:00.000Z`)})`)}</div>`
    : '';

  return `
    <div class="section" style="margin-bottom: 18px; padding: 12px 14px; background: #f9fafb; border: 1px solid #e5e7eb; border-radius: 6px;">
      <div class="section-title">Bezug zur Originalrechnung</div>
      ${reversedLine}
      <div><strong>Rechnungsnummer:</strong> ${escapeHtml(original.number)}</div>
      <div><strong>Rechnungsdatum:</strong> ${escapeHtml(originalDate)}</div>
      <div><strong>Grund:</strong> ${escapeHtml(original.reason)}</div>
    </div>
  `;
};

export const buildInvoiceSellerSection = (
  snapshot: InvoiceSnapshot,
  escapeHtml: EscapeHtml,
): string => {
  if (!isDachRechnungSnapshot(snapshot) || !snapshot.seller) {
    return '';
  }

  const seller = snapshot.seller;

  return `
    <div class="section">
      <div style="font-weight: 700; font-size: 13px;">${escapeHtml(seller.name)}</div>
      ${buildAddressLine(
        seller.address_street,
        seller.address_line2,
        seller.address_zip,
        seller.address_city,
        escapeHtml,
      )}
      ${buildSellerTaxLines(seller, escapeHtml)}
      ${buildSellerBankLines(seller, escapeHtml)}
      ${buildSellerCorporateLines(seller, escapeHtml)}
    </div>
  `;
};

export const buildInvoiceCustomerSection = (
  snapshot: InvoiceSnapshot,
  escapeHtml: EscapeHtml,
): string => {
  const customerName = buildCustomerName(snapshot);
  const cityLine = [
    snapshot.customer.address_zip,
    snapshot.customer.address_city,
  ]
    .filter(Boolean)
    .join(' ');
  const countryLine = formatAddressCountry(
    snapshot.customer.address_country,
    snapshot.seller?.country_iso,
    isDachRechnungSnapshot(snapshot) ? 'de' : 'en',
  );
  const recipientLabel = isDachRechnungSnapshot(snapshot)
    ? 'Rechnungsempfänger'
    : 'Bill to:';
  const vatLabel = isDachRechnungSnapshot(snapshot)
    ? (findCountryPack(snapshot.seller?.country_iso)?.vatIdLabel ?? 'USt-IdNr.')
    : 'VAT ID';

  return `
    <div class="section">
      <div class="section-title">${recipientLabel}</div>
      <div style="font-weight: 600;">${escapeHtml(customerName)}</div>
      ${snapshot.customer.address_street ? `<div>${escapeHtml(snapshot.customer.address_street)}</div>` : ''}
      ${cityLine ? `<div>${escapeHtml(cityLine)}</div>` : ''}
      ${countryLine ? `<div>${escapeHtml(countryLine)}</div>` : ''}
      ${snapshot.customer.vat_id ? `<div>${vatLabel}: ${escapeHtml(snapshot.customer.vat_id)}</div>` : ''}
      ${snapshot.ordering_customer ? `<div style="margin-top: 6px;">${isDachRechnungSnapshot(snapshot) ? 'Auftraggeber' : 'Ordered by'}: ${escapeHtml(buildOrderingCustomerName(snapshot.ordering_customer))}</div>` : ''}
    </div>
  `;
};

export const buildInvoiceMetaSection = (
  snapshot: InvoiceSnapshot,
  invoiceNumber: string,
  escapeHtml: EscapeHtml,
  formatDate: FormatDate,
): string => {
  if (isDachRechnungSnapshot(snapshot)) {
    const paymentTerms =
      !isCreditNoteSnapshot(snapshot) && snapshot.payment_terms?.text
        ? `<div><strong>Zahlungsbedingungen:</strong> ${escapeHtml(snapshot.payment_terms.text)}</div>`
        : '';
    const numberLabel = isCreditNoteSnapshot(snapshot)
      ? 'Belegnummer'
      : 'Rechnungsnummer';
    const dateLabel = isCreditNoteSnapshot(snapshot)
      ? 'Belegdatum'
      : 'Rechnungsdatum';
    const dueDateLine = isCreditNoteSnapshot(snapshot)
      ? ''
      : `<div><strong>Fällig am:</strong> ${escapeHtml(formatDate(snapshot.due_date))}</div>`;

    return `
      <div class="section" style="text-align: right">
        <div><strong>${numberLabel}:</strong> ${escapeHtml(invoiceNumber)}</div>
        <div><strong>${dateLabel}:</strong> ${escapeHtml(formatDate(snapshot.date))}</div>
        ${dueDateLine}
        ${buildSupplyDateLabel(snapshot, formatDate)}
        ${paymentTerms}
      </div>
    `;
  }

  return `
  <div class="section" style="text-align: right">
    <div><strong>Invoice Number:</strong> ${escapeHtml(invoiceNumber)}</div>
    <div><strong>Date:</strong> ${escapeHtml(formatDate(snapshot.date))}</div>
    <div><strong>Due Date:</strong> ${escapeHtml(formatDate(snapshot.due_date))}</div>
  </div>
`;
};

export const buildInvoiceVehicleSection = (
  snapshot: InvoiceSnapshot,
  escapeHtml: EscapeHtml,
): string => {
  if (!snapshot.vehicle) {
    return '';
  }

  const vehicle = snapshot.vehicle;
  const vehicleLabel = isDachRechnungSnapshot(snapshot)
    ? 'Fahrzeug'
    : 'Vehicle';
  const plateLabel = isDachRechnungSnapshot(snapshot) ? 'Kennzeichen' : 'Plate';
  const vinLabel = isDachRechnungSnapshot(snapshot) ? 'FIN' : 'VIN';

  return `
    <div class="section">
      <div class="section-title">${vehicleLabel}:</div>
      <div style="font-weight: 600;">${formatVehicleHeading(vehicle, escapeHtml)}</div>
      ${vehicle.plate ? `<div>${plateLabel}: <strong>${escapeHtml(vehicle.plate)}</strong></div>` : ''}
      ${vehicle.vin ? `<div>${vinLabel}: <span style="font-family: monospace;">${escapeHtml(vehicle.vin)}</span></div>` : ''}
    </div>
  `;
};

export const buildInvoiceItemsTable = (
  snapshot: InvoiceSnapshot,
  escapeHtml: EscapeHtml,
): string => {
  const isDach = isDachRechnungSnapshot(snapshot);
  const numbers = createInvoicePdfNumberFormatter(snapshot);
  const descriptionLabel = isDach ? 'Beschreibung' : 'Description';
  const quantityLabel = isDach ? 'Menge' : 'Qty';
  const unitPriceLabel = isDach ? 'Einzelpreis' : 'Unit Price';
  const totalLabel = isDach ? 'Gesamt' : 'Total';

  const itemsHtml = snapshot.items
    .map((item) => {
      const discountLabel = isDach
        ? buildLineDiscountLabel(item, numbers)
        : null;
      const description = discountLabel
        ? `${item.description} (${discountLabel})`
        : item.description;

      return `
      <tr>
        <td>${escapeHtml(description)}</td>
        <td style="text-align: right">${escapeHtml(numbers.formatQuantity(item.quantity))}</td>
        <td style="text-align: right">${escapeHtml(numbers.formatAmount(item.unit_price))}</td>
        <td style="text-align: right">${escapeHtml(numbers.formatAmount(item.line_total))}</td>
      </tr>
    `;
    })
    .join('');

  return `
    <table>
      <thead>
        <tr>
          <th>${descriptionLabel}</th>
          <th style="text-align: right; width: 80px;">${quantityLabel}</th>
          <th style="text-align: right; width: 100px;">${unitPriceLabel}</th>
          <th style="text-align: right; width: 100px;">${totalLabel}</th>
        </tr>
      </thead>
      <tbody>
        ${itemsHtml}
      </tbody>
    </table>
  `;
};

/** AUT-3583: the trade-in taken as part payment and what is left to pay; empty without one. */
function tradeInTotalRows(
  snapshot: InvoiceSnapshot,
  escapeHtml: EscapeHtml,
): string {
  const offset = snapshot.in_kind_offset;
  if (!offset) return '';
  const numbers = createInvoicePdfNumberFormatter(snapshot);
  const german = isDachRechnungSnapshot(snapshot);
  const creditLabel = german ? 'Anrechnung Inzahlungnahme' : 'Trade-in credit';
  const dueLabel = german ? 'Zahlbetrag' : 'Amount due';
  const amountDue = amountDueAfterOffset(snapshot.total_gross, offset.amount);
  return `
        <div class="total-row">
          <span>${escapeHtml(`${creditLabel}: ${offset.description}`)}:</span>
          <span>${escapeHtml(numbers.formatAmount(`-${offset.amount}`))}</span>
        </div>
        <div class="total-row grand">
          <span>${dueLabel}:</span>
          <span>${escapeHtml(numbers.formatAmount(amountDue))}</span>
        </div>`;
}

export const buildInvoiceTotalsSection = (
  snapshot: InvoiceSnapshot,
  escapeHtml: EscapeHtml,
): string => {
  const numbers = createInvoicePdfNumberFormatter(snapshot);

  if (snapshot.tax_mode === 'MARGIN_SCHEME') {
    const grossLabel = isDachRechnungSnapshot(snapshot) ? 'Brutto:' : 'Gross:';
    const legalNote = resolveMarginSchemeLegalNote(
      snapshot.seller?.country_iso,
    );

    return `
      <div class="totals">
        <div class="total-row grand">
          <span>${grossLabel}</span>
          <span>${escapeHtml(numbers.formatAmount(snapshot.total_gross))}</span>
        </div>${tradeInTotalRows(snapshot, escapeHtml)}
      </div>
      <div class="legal-line">${escapeHtml(legalNote)}</div>
    `;
  }

  const taxBreakdown = buildInvoiceTaxBreakdownSection(snapshot, escapeHtml);

  if (isDachRechnungSnapshot(snapshot)) {
    return `
    ${taxBreakdown}
    <div class="totals">
      <div class="total-row">
        <span>Netto:</span>
        <span>${escapeHtml(numbers.formatAmount(snapshot.total_net))}</span>
      </div>
      <div class="total-row">
        <span>Umsatzsteuer:</span>
        <span>${escapeHtml(numbers.formatAmount(snapshot.total_tax))}</span>
      </div>
      <div class="total-row grand">
        <span>Brutto:</span>
        <span>${escapeHtml(numbers.formatAmount(snapshot.total_gross))}</span>
      </div>
    </div>
  `;
  }

  return `
    <div class="totals">
      <div class="total-row">
        <span>Net:</span>
        <span>${escapeHtml(numbers.formatAmount(snapshot.total_net))}</span>
      </div>
      <div class="total-row">
        <span>Tax:</span>
        <span>${escapeHtml(numbers.formatAmount(snapshot.total_tax))}</span>
      </div>
      <div class="total-row grand">
        <span>Gross:</span>
        <span>${escapeHtml(numbers.formatAmount(snapshot.total_gross))}</span>
      </div>
    </div>
  `;
};

export const buildInvoiceNotesSection = (
  snapshot: InvoiceSnapshot,
  escapeHtml: EscapeHtml,
): string => {
  if (!snapshot.notes) {
    return '';
  }

  const notesLabel = isDachRechnungSnapshot(snapshot) ? 'Anmerkungen' : 'Notes';

  return `
    <div class="section notes-container">
      <div class="section-title">${notesLabel}</div>
      <div>${escapeHtml(snapshot.notes)}</div>
    </div>
  `;
};

export const buildInvoiceHtmlDocument = (
  snapshot: InvoiceSnapshot,
  invoiceNumber: string,
  escapeHtml: EscapeHtml,
  formatDate: FormatDate,
  options: { branded?: boolean; fontFaceCss?: string } = {},
): string => {
  const isDach = isDachRechnungSnapshot(snapshot);
  const headerLeft = isDach
    ? buildInvoiceSellerSection(snapshot, escapeHtml)
    : buildInvoiceCustomerSection(snapshot, escapeHtml);
  const recipientBelow = isDach
    ? buildInvoiceCustomerSection(snapshot, escapeHtml)
    : '';

  return `
  <!DOCTYPE html>
  <html>
  <head>
    <style>${buildInvoiceDocumentStyles(options.branded, options.fontFaceCss, snapshot)}</style>
  </head>
  <body>
    ${buildInvoiceHeader(invoiceNumber, escapeHtml, snapshot)}
    ${buildCreditNoteOriginalReferenceSection(snapshot, escapeHtml, formatDate)}

    <div style="display: flex; justify-content: space-between;">
      ${headerLeft}
      ${buildInvoiceMetaSection(snapshot, invoiceNumber, escapeHtml, formatDate)}
    </div>

    ${recipientBelow}
    ${buildInvoiceVehicleSection(snapshot, escapeHtml)}
    ${buildInvoiceItemsTable(snapshot, escapeHtml)}
    ${buildInvoiceTotalsSection(snapshot, escapeHtml)}
    ${buildInvoiceNotesSection(snapshot, escapeHtml)}
  </body>
  </html>
`;
};

export const buildBrandedLetterheadHeaderTemplate = (
  branding: InvoiceSnapshot['branding'] | undefined,
  logoDataUrl: string | null,
  escapeHtml: EscapeHtml,
  fontFaceCss = '',
): string => {
  if (!branding) return '<div></div>';
  const { tokens } = branding;
  const bandColor =
    tokens.header_band === 'primary'
      ? tokens.primary_color
      : tokens.header_band === 'secondary'
        ? tokens.secondary_color
        : 'transparent';
  const headerText = wrapAndEllipsizeDecorativeText(
    tokens.header_text,
    HEADER_DECORATIVE_WIDTH_MM,
    HEADER_DECORATIVE_MAX_LINES,
  )
    .lines.map(
      (line) =>
        `<span class="decorative-header-line" style="display:block;white-space:nowrap">${escapeHtml(line)}</span>`,
    )
    .join('');
  return `<style>${fontFaceCss}</style><div style="width:100%;height:32mm;padding:3mm 16mm 0;box-sizing:border-box;font-family:'ACP Sans',sans-serif;">
    <div style="height:3mm;background:${bandColor};-webkit-print-color-adjust:exact;print-color-adjust:exact;margin:0 -16mm 2mm"></div>
    <div style="height:18mm;display:flex;align-items:center;justify-content:space-between;gap:8mm;">
      ${logoDataUrl ? `<img alt="" src="${logoDataUrl}" style="width:45mm;height:18mm;object-fit:contain;object-position:left center" />` : '<span></span>'}
      <span style="display:block;max-width:${HEADER_DECORATIVE_WIDTH_MM}mm;max-height:16mm;overflow:hidden;text-align:right;color:${tokens.primary_color};font-size:9pt;line-height:1.2">${headerText}</span>
    </div>
  </div>`;
};

export const buildBrandedInvoiceHeaderTemplate = (
  snapshot: InvoiceSnapshot,
  logoDataUrl: string | null,
  escapeHtml: EscapeHtml,
  fontFaceCss = '',
): string =>
  buildBrandedLetterheadHeaderTemplate(
    snapshot.branding,
    logoDataUrl,
    escapeHtml,
    fontFaceCss,
  );

export const buildInvoiceFooterTemplate = (
  invoiceNumber: string,
  escape: EscapeHtml,
  snapshot: InvoiceSnapshot,
  fontFaceCss = '',
  localizedTitlePrefix?: string | null,
): string => {
  const prefix = localizedTitlePrefix ?? resolveLegacyDocumentTitle(snapshot);
  const footerDocumentLocale = resolvePdfFooterDocumentLocale(snapshot);
  if (snapshot.template_version === 'invoice-brand-v1' && snapshot.branding) {
    const { tokens } = snapshot.branding;
    const bandColor =
      tokens.footer_band === 'primary'
        ? tokens.primary_color
        : tokens.footer_band === 'secondary'
          ? tokens.secondary_color
          : 'transparent';
    const footerText =
      wrapAndEllipsizeDecorativeText(
        snapshot.branding.tokens.footer_text,
        FOOTER_DECORATIVE_WIDTH_MM,
        FOOTER_DECORATIVE_MAX_LINES,
      ).lines[0] ?? '';
    return `<style>${fontFaceCss}</style><div style="width:100%;height:28mm;padding:0 16mm 4mm;box-sizing:border-box;font-family:'ACP Sans',sans-serif;font-size:8pt;color:#6b7280;">
      <div style="height:3mm;background:${bandColor};-webkit-print-color-adjust:exact;print-color-adjust:exact;margin:0 -16mm 2mm"></div>
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8mm;max-height:16mm;overflow:hidden">
        <span style="max-width:${FOOTER_DECORATIVE_WIDTH_MM}mm;overflow:hidden;white-space:nowrap;font-size:9pt">${escape(footerText)}</span>
        <span>${escape(prefix)} ${escape(invoiceNumber)} · <span class="pageNumber"></span> / <span class="totalPages"></span></span>
      </div>
    </div>`;
  }
  return buildPdfFooterTemplate(
    `${prefix} ${escape(invoiceNumber)}`,
    footerDocumentLocale,
  );
};
