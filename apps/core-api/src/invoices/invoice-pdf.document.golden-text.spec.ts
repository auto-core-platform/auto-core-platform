import { describe, expect, it } from 'vitest';
import {
  I18N_TRANSLATION_BUNDLE_VERSION,
  type DisplayLanguage,
} from '../common/i18n/display-language.js';
import { LEGACY_I18N_TRANSLATION_BUNDLE_VERSION } from '../common/i18n/pdf-resource-bundle.js';
import {
  loadPdfLocaleJson,
  pdfLocaleString,
} from '../common/i18n/pdf-locale-test-helpers.js';
import { resolveInvoicePdfLayoutContext } from './invoice-pdf-layout-context.js';
import {
  buildTestInvoiceDocument,
  invoiceText,
} from './invoice-pdf.spec.support.js';
import type { InvoiceSnapshot } from './invoice-snapshot.js';

describe('invoice document golden text', () => {
  const dePdf = loadPdfLocaleJson('de');
  const enPdf = loadPdfLocaleJson('en');

  const createV2Snapshot = (): InvoiceSnapshot => ({
    schema_version: 2,
    document_kind: 'INVOICE',
    id: 'inv-1',
    invoice_number: 'RE-2026-0042',
    date: '2026-04-07',
    due_date: '2026-04-21',
    total_net: '100.00',
    total_tax: '20.00',
    total_gross: '120.00',
    notes: 'Please pay within 14 days.',
    tax_mode: 'STANDARD',
    seller: {
      name: 'E2E GmbH',
      country_iso: 'AT',
      address_street: 'Hauptstraße 1',
      address_line2: null,
      address_zip: '1010',
      address_city: 'Wien',
      tax_number: null,
      vat_id: 'ATU12345678',
      iban: null,
      bic: null,
      bank_name: null,
      email: null,
      phone: null,
      registration_number: null,
      registration_court: null,
      representatives: null,
    },
    customer: {
      type: 'PRIVATE',
      company_name: null,
      first_name: 'Ada',
      last_name: 'Lovelace',
      email: null,
      phone: null,
      vat_id: null,
      address_street: 'Kundenstraße 2',
      address_city: 'Wien',
      address_zip: '1020',
      address_country: 'AT',
    },
    vehicle: {
      make: 'Demo',
      model: 'City',
      year: 2020,
      engine_code: null,
      plate: 'W-12345A',
      vin: 'VIN00000000000001',
    },
    items: [
      {
        description: 'Service',
        quantity: '1',
        unit_price: '100.00',
        tax_rate: '20',
        line_discount_type: null,
        line_discount_value: null,
        line_total: '100.00',
        revenue_group_name: null,
      },
    ],
    tax_breakdown: [
      { rate: '20', net: '100.00', tax: '20.00', gross: '120.00' },
    ],
    snapshot_created_at: '2026-04-07T12:00:00.000Z',
  });

  const renderInvoice = (
    snapshot: InvoiceSnapshot,
    locale?: DisplayLanguage,
  ): string => {
    const withLocale =
      locale === undefined
        ? snapshot
        : {
            ...snapshot,
            document_locale: locale,
            format_locale: 'de-AT' as const,
            translation_bundle_version: I18N_TRANSLATION_BUNDLE_VERSION,
            legal_text_version: null,
          };
    return invoiceText(withLocale);
  };

  it.each([
    ['AT', 'UID'],
    ['DE', 'USt-IdNr.'],
    ['CH', 'USt-IdNr.'],
    ['', 'USt-IdNr.'],
    [undefined, 'USt-IdNr.'],
    [null, 'USt-IdNr.'],
  ])(
    'keeps localized German customer VAT labels for seller %o',
    (country, label) => {
      const snapshot = createV2Snapshot();
      snapshot.seller!.country_iso = country as never;
      snapshot.customer.vat_id = 'VAT-FIXTURE';
      expect(renderInvoice(snapshot, 'de')).toContain(`${label}: VAT-FIXTURE`);
    },
  );

  it('AUT-1168 S1: DE address block reads salutation, title, name and suffix', () => {
    const snapshot = createV2Snapshot();
    Object.assign(snapshot.customer, {
      salutation: 'MR',
      title: 'Dr.',
      title_suffix: 'BSc',
      first_name: 'Max',
      last_name: 'Muster',
    });
    expect(renderInvoice(snapshot, 'de')).toContain(
      'Herrn Dr. Max Muster, BSc',
    );
  });

  it('AUT-1168: EN address block uses the English salutation', () => {
    const snapshot = createV2Snapshot();
    Object.assign(snapshot.customer, { salutation: 'MS', title: 'Dr.' });
    expect(renderInvoice(snapshot, 'en')).toContain('Ms Dr. Ada Lovelace');
  });

  it('AUT-1168: no stray comma or empty title without salutation fields', () => {
    const text = renderInvoice(createV2Snapshot(), 'de');
    expect(text).toContain('Ada Lovelace');
    expect(text).not.toContain('Ada Lovelace,');
  });

  it('AUT-644: prints the Altteil VAT wording and titles a core refund', () => {
    const wording =
      'zzgl. Umsatzsteuer 19 % auf den Wert des Altteils von EUR 50,00 (10 % von EUR 500,00)';
    const snapshot = createV2Snapshot();
    snapshot.items[0] = { ...snapshot.items[0], description: wording };
    expect(renderInvoice(snapshot, 'de')).toContain(wording);

    const refund = {
      ...createV2Snapshot(),
      document_kind: 'CREDIT_NOTE',
      credit_title: 'Rechnungskorrektur – Altteilrückgabe',
      original_document: { number: 'RE-2026-0042', date: '2026-04-07' },
    } as unknown as InvoiceSnapshot;
    const text = renderInvoice(refund, 'de');
    expect(text).toContain('Rechnungskorrektur – Altteilrückgabe');
    expect(text).not.toContain('Gutschrift');
  });

  it('AUT-1168: companies never get a personal salutation', () => {
    const snapshot = createV2Snapshot();
    Object.assign(snapshot.customer, {
      type: 'COMPANY',
      company_name: 'Muster GmbH',
      salutation: 'MR',
      title: 'Dr.',
    });
    const text = renderInvoice(snapshot, 'de');
    expect(text).toContain('Muster GmbH');
    expect(text).not.toContain('Herrn');
  });

  it.each(['de', 'en'] as const)(
    'keeps the company-name fallback in localized %s documents',
    (locale) => {
      const snapshot = createV2Snapshot();
      snapshot.customer.type = 'COMPANY';
      snapshot.customer.company_name = null;
      snapshot.customer.first_name = 'Synthetic';
      snapshot.customer.last_name = 'Person';
      expect(renderInvoice(snapshot, locale)).toContain('Synthetic Person');
    },
  );

  it('keeps historical German labels when document_locale is absent', () => {
    const snapshot = createV2Snapshot();
    const text = renderInvoice(snapshot);
    expect(text).toContain('Rechnung');
    expect(text).toContain('Rechnungsempfänger');
    expect(text).toContain(pdfLocaleString(dePdf, 'invoice.taxBreakdownTitle'));
  });

  it('re-renders pre-resources-v1 snapshots with the text of the frozen wording', () => {
    const snapshot: InvoiceSnapshot = {
      ...createV2Snapshot(),
      document_locale: 'de',
      format_locale: 'de-AT',
      translation_bundle_version: LEGACY_I18N_TRANSLATION_BUNDLE_VERSION,
      legal_text_version: null,
    };
    expect(resolveInvoicePdfLayoutContext(snapshot)).toBeNull();
    expect(invoiceText(snapshot)).toBe(invoiceText(createV2Snapshot()));
    expect(invoiceText(snapshot)).toContain(
      pdfLocaleString(dePdf, 'invoice.taxBreakdownTitle'),
    );
  });

  it('renders localized DE labels from pdf.json including tax breakdown', () => {
    const text = renderInvoice(createV2Snapshot(), 'de');
    expect(text).toContain(pdfLocaleString(dePdf, 'invoice.title'));
    expect(text).toContain(pdfLocaleString(dePdf, 'invoice.recipientLabel'));
    expect(text).toContain(
      pdfLocaleString(dePdf, 'invoice.vehicleSectionTitle'),
    );
    expect(text).toContain(pdfLocaleString(dePdf, 'invoice.plateLabel'));
    expect(text).toContain(pdfLocaleString(dePdf, 'invoice.notesTitle'));
    expect(text).toContain('Please pay within 14 days.');
    expect(text).toContain(pdfLocaleString(dePdf, 'invoice.taxBreakdownTitle'));
  });

  it('AUT-2541: omits the notes section when no customer-visible note exists', () => {
    const text = renderInvoice({ ...createV2Snapshot(), notes: null }, 'de');
    expect(text).not.toContain(pdfLocaleString(dePdf, 'invoice.notesTitle'));
    expect(text).not.toContain('INTERNAL-ONLY');
  });

  it('renders English labels and footer title from pdf.json', () => {
    const snapshot = {
      ...createV2Snapshot(),
      document_locale: 'en' as const,
      format_locale: 'de-AT' as const,
      translation_bundle_version: I18N_TRANSLATION_BUNDLE_VERSION,
      legal_text_version: null,
    };
    const text = renderInvoice(snapshot, 'en');
    expect(text).toContain(pdfLocaleString(enPdf, 'invoice.title'));
    expect(text).toContain(pdfLocaleString(enPdf, 'invoice.recipientLabel'));
    expect(text).toContain(
      pdfLocaleString(enPdf, 'invoice.vehicleSectionTitle'),
    );
    expect(text).toContain(pdfLocaleString(enPdf, 'invoice.notesTitle'));
    expect(text).toContain(pdfLocaleString(enPdf, 'invoice.taxBreakdownTitle'));
    expect(text).toContain(
      pdfLocaleString(enPdf, 'legal.authoritativeGermanNotice'),
    );

    expect(buildTestInvoiceDocument(snapshot).snapshot.footer.label).toContain(
      pdfLocaleString(enPdf, 'invoice.title'),
    );
  });

  const orderingCustomer = {
    type: 'COMPANY' as const,
    company_name: 'Synthetic Orderer GmbH',
    first_name: 'Synthetic',
    last_name: 'Orderer',
  };

  it.each([
    ['de', dePdf],
    ['en', enPdf],
  ] as const)(
    'shows recipient, ordering customer and vehicle for a bill-to invoice (%s)',
    (locale, pdf) => {
      const snapshot = {
        ...createV2Snapshot(),
        ordering_customer: orderingCustomer,
      };
      const text = renderInvoice(snapshot, locale);
      expect(text).toContain(pdfLocaleString(pdf, 'invoice.recipientLabel'));
      expect(text).toContain('Ada Lovelace');
      expect(text).toContain(
        `${pdfLocaleString(pdf, 'invoice.orderedByLabel')}: Synthetic Orderer GmbH`,
      );
      expect(text).toContain(
        pdfLocaleString(pdf, 'invoice.vehicleSectionTitle'),
      );
      expect(text).toContain('W-12345A');
    },
  );

  it('shows the ordering customer without a frozen locale', () => {
    const snapshot = {
      ...createV2Snapshot(),
      ordering_customer: orderingCustomer,
    };
    expect(invoiceText(snapshot)).toContain(
      'Auftraggeber: Synthetic Orderer GmbH',
    );
  });

  it.each(['de', 'en'] as const)(
    'omits the ordering customer without a bill-to (%s)',
    (locale) => {
      const text = renderInvoice(createV2Snapshot(), locale);
      expect(text).not.toContain('Auftraggeber');
      expect(text).not.toContain('Ordered by');
    },
  );
});
