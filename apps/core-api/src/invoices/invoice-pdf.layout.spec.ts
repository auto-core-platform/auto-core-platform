import { I18N_TRANSLATION_BUNDLE_VERSION } from '../common/i18n/display-language.js';
import { escapeHtml } from '../common/pdf/pdf-layout.js';
import {
  buildBrandedInvoiceHeaderTemplate,
  buildCreditNoteOriginalReferenceSection,
  buildInvoiceCustomerSection,
  buildInvoiceDocumentStyles,
  buildInvoiceFooterTemplate,
  buildInvoiceHeader,
  buildInvoiceHtmlDocument,
  buildInvoiceItemsTable,
  buildInvoiceMetaSection,
  buildInvoiceNotesSection,
  buildInvoiceSellerSection,
  buildInvoiceTaxBreakdownSection,
  buildInvoiceTotalsSection,
  buildInvoiceVehicleSection,
  isDachRechnungSnapshot,
  MARGIN_SCHEME_LEGAL_NOTES,
  resolveMarginSchemeLegalNote,
} from './invoice-pdf.layout.js';
import { createInvoicePdfDateFormatter } from './invoice-pdf-date-format.helpers.js';
import { resolveInvoicePdfLayoutContext } from './invoice-pdf-layout-context.js';
import { buildInvoiceHtmlDocumentForSnapshot } from './invoice-pdf-localized.layout.js';
import { buildInvoiceSnapshotV2 } from './invoice-snapshot-v2.js';
import { toRenderableInvoiceSnapshot } from './invoice-snapshot-render.adapter.js';
import type { InvoiceSnapshot } from './invoice-snapshot.js';
import {
  CustomerType,
  DiscountType,
  InvoiceStatus,
  InvoiceTaxMode,
  Prisma,
  RksvMode,
} from '@prisma/client';
import { customerRow, vehicleRow } from './invoice-fixtures.spec.support.js';

describe('invoice-pdf.layout', () => {
  const createV2Seller = () => ({
    name: 'E2E GmbH',
    country_iso: 'DE' as const,
    address_street: 'Hauptstraße 1',
    address_line2: null,
    address_zip: '10115',
    address_city: 'Berlin',
    tax_number: '27/123/45678',
    vat_id: 'DE123456789',
    iban: 'DE89370400440532013000',
    bic: 'COBADEFFXXX',
    bank_name: 'Commerzbank',
    email: 'rechnung@e2e.example',
    phone: '+4930123456',
    registration_number: 'HRB 123456',
    seller_contact_name: null,
    electronic_address: null,
    electronic_address_scheme: null,
    payment_means_code: null,
    registration_court: 'Amtsgericht Berlin',
    representatives: 'Max Mustermann',
  });

  const createV2Snapshot = (): InvoiceSnapshot => ({
    id: 'invoice-v2-1',
    invoice_number: 'RE-2026-0042',
    date: '2026-09-20T00:00:00.000Z',
    due_date: '2026-10-04T00:00:00.000Z',
    total_net: '250.00',
    total_tax: '50.00',
    total_gross: '300.00',
    notes: 'Bitte überweisen.',
    tax_mode: 'STANDARD',
    schema_version: 2,
    currency: 'EUR',
    seller: createV2Seller(),
    supply_date_from: '2026-09-18',
    supply_date_to: '2026-09-20',
    payment_terms: {
      days: 14,
      text: 'Zahlbar innerhalb von 14 Tagen ohne Abzug.',
    },
    tax_breakdown: [
      { rate: '20.00', net: '250.00', tax: '50.00', gross: '300.00' },
    ],
    customer: {
      type: 'COMPANY',
      company_name: 'Kunden AG',
      first_name: 'Erika',
      last_name: 'Muster',
      email: 'erika@kunden.example',
      phone: '+43111111',
      vat_id: 'DE987654321',
      address_street: 'Kundenweg 9',
      address_city: 'München',
      address_zip: '80331',
      address_country: 'Deutschland',
    },
    vehicle: {
      make: 'BMW',
      model: '320d',
      year: 2019,
      engine_code: null,
      vin: 'WBA8E9G50JNU12345',
      plate: 'M-AB 1234',
    },
    items: [
      {
        description: 'Inspektion inkl. Ölwechsel',
        quantity: '1.250',
        unit_price: '200.00',
        tax_rate: '20.00',
        line_discount_type: 'PERCENTAGE',
        line_discount_value: '10.00',
        line_total: '270.00',
        revenue_group_name: 'Service',
      },
    ],
    snapshot_created_at: '2026-09-20T12:00:00.000Z',
  });

  const createBrandedSnapshot = (): InvoiceSnapshot => ({
    ...createV2Snapshot(),
    template_version: 'invoice-brand-v1',
    branding: {
      schema_version: 1,
      profile_id: 'profile-1',
      profile_revision: 3,
      preset_id: 'standard-v1',
      renderer_version: 'invoice-brand-v1',
      font_id: 'acp-sans-v1',
      tokens: {
        primary_color: '#334155',
        secondary_color: '#E5E7EB',
        header_band: 'primary',
        footer_band: 'secondary',
        header_text: 'Workshop',
        footer_text: 'Footer',
      },
      logo: null,
      resolved_at: '2026-09-20T12:00:00.000Z',
    },
  });

  const createSnapshot = (): InvoiceSnapshot => ({
    id: 'invoice-1',
    invoice_number: 'RE-2026-0001',
    date: '2026-04-07',
    due_date: '2026-04-14',
    total_net: '100.00',
    total_tax: '20.00',
    total_gross: '120.00',
    notes: 'Payment within 14 days',
    tax_mode: 'STANDARD',
    customer: {
      type: 'PRIVATE',
      company_name: null,
      first_name: 'Ada',
      last_name: 'Lovelace',
      email: 'ada@example.com',
      phone: '+43123456',
      vat_id: null,
      address_street: 'Teststraße 1',
      address_city: 'Wien',
      address_zip: '1010',
      address_country: 'Austria',
    },
    vehicle: {
      make: 'VW',
      model: 'Golf',
      year: 2020,
      engine_code: null,
      plate: 'W-1234X',
      vin: 'WVWZZZ1234567890',
    },
    items: [
      {
        description: 'Oil change service',
        quantity: '1',
        unit_price: '100.00',
        tax_rate: '20',
        line_discount_type: null,
        line_discount_value: null,
        line_total: '100.00',
        revenue_group_name: 'Service',
      },
    ],
    snapshot_created_at: '2026-04-07T12:00:00.000Z',
  });

  const formatDate = (val: string | Date) =>
    typeof val === 'string' ? val : val.toISOString().slice(0, 10);

  const formatGermanDate = (val: string | Date) => {
    const date = typeof val === 'string' ? new Date(val) : val;
    return date.toLocaleDateString('de-DE', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });
  };

  describe('isDachRechnungSnapshot', () => {
    it('returns true for schema_version 2 snapshots with seller identity', () => {
      expect(isDachRechnungSnapshot(createV2Snapshot())).toBe(true);
    });

    it('returns false for legacy v1 snapshots', () => {
      expect(isDachRechnungSnapshot(createSnapshot())).toBe(false);
    });
  });

  describe('buildInvoiceDocumentStyles', () => {
    it('composes base PDF styles and shared table primitives', () => {
      const styles = buildInvoiceDocumentStyles();
      expect(styles).toContain('box-sizing: border-box');
      expect(styles).toContain('border-collapse: collapse');
      expect(styles).toContain('display: table-header-group');
      expect(styles).toContain('break-inside: avoid');
      expect(styles).toContain('.totals');
      expect(styles).toContain('table-layout: fixed');
    });

    it('keeps branded financial table headers in ACP colors', () => {
      const styles = buildInvoiceDocumentStyles(
        true,
        '',
        createBrandedSnapshot(),
      );
      const tableHeaderBackgroundRules = (
        styles.match(/th\s*\{[^}]*\}/g) ?? []
      ).filter((rule) => rule.includes('background:'));

      expect(tableHeaderBackgroundRules).toHaveLength(1);
      expect(tableHeaderBackgroundRules[0]).toContain('background: #f9fafb;');
      expect(tableHeaderBackgroundRules[0]).not.toContain('#E5E7EB');
    });
  });

  describe('buildInvoiceFooterTemplate', () => {
    it('uses shared buildPdfFooterTemplate primitive with invoice prefix', () => {
      const footer = buildInvoiceFooterTemplate(
        'RE-2026-0001',
        escapeHtml,
        createSnapshot(),
      );
      expect(footer).toContain('Invoice RE-2026-0001');
      expect(footer).toContain('class="pageNumber"');
      expect(footer).toContain('class="totalPages"');
    });

    it('uses Rechnung prefix for v2 snapshots', () => {
      const footer = buildInvoiceFooterTemplate(
        'RE-2026-0042',
        escapeHtml,
        createV2Snapshot(),
      );
      expect(footer).toContain('Rechnung RE-2026-0042');
      expect(footer).not.toContain('Invoice');
    });

    it('preserves branded footer band colors in print output', () => {
      const snapshot = createBrandedSnapshot();
      const footer = buildInvoiceFooterTemplate(
        'RE-2026-0042',
        escapeHtml,
        snapshot,
      );

      expect(footer).toContain(
        'background:#E5E7EB;-webkit-print-color-adjust:exact;print-color-adjust:exact',
      );
    });

    it('uses one-line 9pt decorative footer text and keeps page numbers at 8pt', () => {
      const footer = buildInvoiceFooterTemplate(
        'RE-2026-0042',
        escapeHtml,
        createBrandedSnapshot(),
      );
      const decorativeText = footer.match(
        /<span style="[^"]*">Footer<\/span>/,
      )?.[0];

      expect(decorativeText).toContain('font-size:9pt');
      expect(decorativeText).toContain('white-space:nowrap');
      expect(footer).toContain('font-size:8pt;color:#6b7280');
    });
  });

  describe('buildBrandedInvoiceHeaderTemplate', () => {
    it('preserves branded header band colors in print output', () => {
      const header = buildBrandedInvoiceHeaderTemplate(
        createBrandedSnapshot(),
        null,
        escapeHtml,
      );

      expect(header).toContain(
        'background:#334155;-webkit-print-color-adjust:exact;print-color-adjust:exact',
      );
    });

    it('uses two-line 9pt ellipsis for a long decorative header', () => {
      const snapshot = createBrandedSnapshot();
      const headerText = 'Workshop & North '.repeat(8).slice(0, 120);
      snapshot.branding!.tokens.header_text = headerText;
      const header = buildBrandedInvoiceHeaderTemplate(
        snapshot,
        null,
        escapeHtml,
      );
      const decorativeLines =
        header.match(
          /<span class="decorative-header-line"[^>]*>[\s\S]*?<\/span>/g,
        ) ?? [];

      expect(header).toContain('font-size:9pt');
      expect(decorativeLines).toHaveLength(2);
      for (const line of decorativeLines) {
        expect(line).toContain('style="display:block;white-space:nowrap"');
      }
      expect(decorativeLines[0]).toContain('Workshop &amp; North');
      expect(decorativeLines[1]).toMatch(/…<\/span>$/);
    });

    it('renders an explicit ellipsis for an overflowing one-line footer', () => {
      const snapshot = createBrandedSnapshot();
      snapshot.branding!.tokens.footer_text = 'Service footer '.repeat(12);
      const footer = buildInvoiceFooterTemplate(
        'RE-2026-0042',
        escapeHtml,
        snapshot,
      );

      expect(footer).toMatch(/Service footer.*…<\/span>/);
    });
  });

  describe('buildInvoiceHeader', () => {
    it('renders legacy header with escaped invoice number', () => {
      const header = buildInvoiceHeader(
        'RE-2026-0001',
        escapeHtml,
        createSnapshot(),
      );
      expect(header).toContain('<h1>Invoice</h1>');
      expect(header).toContain('RE-2026-0001');
    });

    it('renders Rechnung title for v2 snapshots', () => {
      const header = buildInvoiceHeader(
        'RE-2026-0042',
        escapeHtml,
        createV2Snapshot(),
      );
      expect(header).toContain('<h1>Rechnung</h1>');
      expect(header).not.toContain('<h1>Invoice</h1>');
    });
  });

  describe('buildInvoiceSellerSection', () => {
    it.each([
      ['AT', 'UID'],
      ['CH', 'USt-IdNr.'],
      ['', 'USt-IdNr.'],
      [undefined, 'USt-IdNr.'],
      [null, 'USt-IdNr.'],
    ])('keeps seller VAT labels for country %p', (country, label) => {
      const snapshot = createV2Snapshot();
      snapshot.seller!.country_iso = country as never;
      expect(buildInvoiceSellerSection(snapshot, escapeHtml)).toContain(
        `${label}: DE123456789`,
      );
    });

    it('renders seller identity from snapshot for v2 invoices', () => {
      const html = buildInvoiceSellerSection(createV2Snapshot(), escapeHtml);
      expect(html).toContain('E2E GmbH');
      expect(html).toContain('Hauptstraße 1');
      expect(html).toContain('10115 Berlin');
      expect(html).toContain('USt-IdNr.: DE123456789');
      expect(html).toContain('Steuernummer: 27/123/45678');
      expect(html).toContain('IBAN: DE89370400440532013000');
    });

    it('returns empty string for legacy v1 snapshots', () => {
      expect(buildInvoiceSellerSection(createSnapshot(), escapeHtml)).toBe('');
    });
  });

  describe('AUT-2642 customer country line', () => {
    const withCountry = (
      sellerIso: 'AT' | 'DE',
      country: string,
      locale?: 'de' | 'en',
    ) => {
      const snapshot = createV2Snapshot();
      snapshot.seller!.country_iso = sellerIso;
      snapshot.customer.address_country = country;
      if (locale) {
        Object.assign(snapshot, {
          document_locale: locale,
          format_locale: locale === 'de' ? 'de-AT' : 'en-GB',
          translation_bundle_version: I18N_TRANSLATION_BUNDLE_VERSION,
          legal_text_version: null,
        });
      }
      return snapshot;
    };
    const localized = (snapshot: InvoiceSnapshot) =>
      buildInvoiceHtmlDocumentForSnapshot(
        snapshot,
        'RE-2026-0042',
        escapeHtml,
        createInvoicePdfDateFormatter(snapshot),
        resolveInvoicePdfLayoutContext(snapshot),
      );

    it('prints no country for a customer in the seller country', () => {
      const snapshot = withCountry('AT', 'AT', 'de');
      expect(buildInvoiceCustomerSection(snapshot, escapeHtml)).not.toContain(
        '<div>AT</div>',
      );
      expect(localized(snapshot)).not.toContain('<div>AT</div>');
    });

    it('prints the German country name for a DE customer of an AT seller', () => {
      const snapshot = withCountry('AT', 'DE', 'de');
      expect(buildInvoiceCustomerSection(snapshot, escapeHtml)).toContain(
        '<div>Deutschland</div>',
      );
      expect(localized(snapshot)).toContain('<div>Deutschland</div>');
    });

    it('prints the English country name in an English document', () => {
      expect(localized(withCountry('AT', 'DE', 'en'))).toContain(
        '<div>Germany</div>',
      );
    });

    it('never changes free text and leaves the snapshot untouched', () => {
      const snapshot = withCountry('AT', 'Schweiz (CH)', 'de');
      const before = JSON.stringify(snapshot);
      expect(localized(snapshot)).toContain('<div>Schweiz (CH)</div>');
      expect(JSON.stringify(snapshot)).toBe(before);
    });
  });

  describe('buildInvoiceCustomerSection', () => {
    it.each(['CH', '', undefined, null])(
      'keeps unknown seller country %p VAT fallback',
      (country) => {
        const snapshot = createV2Snapshot();
        snapshot.seller!.country_iso = country as never;
        expect(buildInvoiceCustomerSection(snapshot, escapeHtml)).toContain(
          'USt-IdNr.: DE987654321',
        );
      },
    );

    it('keeps the legacy v1 VAT label', () => {
      const snapshot = createSnapshot();
      snapshot.customer.vat_id = 'ATU12345678';
      expect(buildInvoiceCustomerSection(snapshot, escapeHtml)).toContain(
        'VAT ID: ATU12345678',
      );
    });

    it('renders private customer details', () => {
      const html = buildInvoiceCustomerSection(createSnapshot(), escapeHtml);
      expect(html).toContain('Ada Lovelace');
      expect(html).toContain('Teststraße 1');
      expect(html).toContain('1010 Wien');
      expect(html).toContain('Bill to:');
    });

    it('renders company name for COMPANY type customer', () => {
      const snapshot = createSnapshot();
      snapshot.customer.type = 'COMPANY';
      snapshot.customer.company_name = 'Ada Corp';
      const html = buildInvoiceCustomerSection(snapshot, escapeHtml);
      expect(html).toContain('Ada Corp');
    });

    it('uses German recipient label for v2 snapshots', () => {
      const html = buildInvoiceCustomerSection(createV2Snapshot(), escapeHtml);
      expect(html).toContain('Rechnungsempfänger');
      expect(html).toContain('Kunden AG');
      expect(html).toContain('USt-IdNr.: DE987654321');
      expect(html).not.toContain('Bill to:');
    });

    it('uses UID for AT v2 customer VAT labels', () => {
      const snapshot = createV2Snapshot();
      snapshot.seller = {
        ...snapshot.seller!,
        country_iso: 'AT',
        vat_id: 'ATU12345678',
      };
      snapshot.customer.vat_id = 'ATU98765432';

      const html = buildInvoiceCustomerSection(snapshot, escapeHtml);
      expect(html).toContain('UID: ATU98765432');
      expect(html).not.toContain('USt-IdNr.');
    });
  });

  describe('buildInvoiceMetaSection', () => {
    it('renders metadata with formatted dates', () => {
      const html = buildInvoiceMetaSection(
        createSnapshot(),
        'RE-2026-0001',
        escapeHtml,
        formatDate,
      );
      expect(html).toContain('RE-2026-0001');
      expect(html).toContain('2026-04-07');
      expect(html).toContain('2026-04-14');
    });

    it('renders German metadata, supply period and payment terms for v2', () => {
      const html = buildInvoiceMetaSection(
        createV2Snapshot(),
        'RE-2026-0042',
        escapeHtml,
        formatGermanDate,
      );
      expect(html).toContain('Rechnungsnummer:');
      expect(html).toContain('Rechnungsdatum:');
      expect(html).toContain('Fällig am:');
      expect(html).toContain('Leistungszeitraum:');
      expect(html).toContain('18.09.2026');
      expect(html).toContain('20.09.2026');
      expect(html).toContain('Zahlungsbedingungen:');
      expect(html).toContain('Zahlbar innerhalb von 14 Tagen ohne Abzug.');
    });
  });

  describe('buildInvoiceVehicleSection', () => {
    it('returns empty string when vehicle is null', () => {
      const snapshot = createSnapshot();
      snapshot.vehicle = null;
      expect(buildInvoiceVehicleSection(snapshot, escapeHtml)).toBe('');
    });

    it('renders vehicle make, model, year, plate, and VIN', () => {
      const html = buildInvoiceVehicleSection(createSnapshot(), escapeHtml);
      expect(html).toContain('VW Golf (2020)');
      expect(html).toContain('W-1234X');
      expect(html).toContain('WVWZZZ1234567890');
    });

    it('AUT-1882: omits an unknown year and empty make/model instead of printing 0', () => {
      const snapshot = createSnapshot();
      snapshot.vehicle = {
        ...snapshot.vehicle!,
        make: '',
        model: '',
        year: 0,
      };
      const html = buildInvoiceVehicleSection(snapshot, escapeHtml);
      expect(html).not.toContain('(0)');
      expect(html).not.toMatch(/>\s*0\s*</);
    });

    it('uses German vehicle labels for v2 snapshots', () => {
      const html = buildInvoiceVehicleSection(createV2Snapshot(), escapeHtml);
      expect(html).toContain('Fahrzeug');
      expect(html).toContain('Kennzeichen');
      expect(html).toContain('FIN');
    });
  });

  describe('buildInvoiceItemsTable', () => {
    it('renders item row details', () => {
      const html = buildInvoiceItemsTable(createSnapshot(), escapeHtml);
      expect(html).toContain('Oil change service');
      expect(html).toContain('100.00');
    });

    it('uses German table headers and line discount for v2 snapshots', () => {
      const html = buildInvoiceItemsTable(createV2Snapshot(), escapeHtml);
      expect(html).toContain('Beschreibung');
      expect(html).toContain('Menge');
      expect(html).toContain('Einzelpreis');
      expect(html).toContain('Gesamt');
      expect(html).toContain('Inspektion inkl. Ölwechsel');
      expect(html).toContain('1,25');
      expect(html).toContain('€\u00A0270,00');
      expect(html).toContain('Rabatt 10%');
      expect(html).not.toContain('revenue_group_name');
      expect(html).not.toContain('8400');
    });

    // AUT-1709: margin-scheme (§ 24 UStG) invoices show no VAT rate on their lines in either PDF layout.
    it.each([
      [
        'standard layout',
        (snapshot: InvoiceSnapshot) =>
          buildInvoiceItemsTable(snapshot, escapeHtml),
      ],
      [
        'localized layout',
        (snapshot: InvoiceSnapshot) => {
          Object.assign(snapshot, {
            document_locale: 'de',
            format_locale: 'de-AT',
            translation_bundle_version: I18N_TRANSLATION_BUNDLE_VERSION,
            legal_text_version: null,
          });
          // A frozen locale is what routes the PDF through the localized items table.
          expect(resolveInvoicePdfLayoutContext(snapshot)).not.toBeNull();
          const html = buildInvoiceHtmlDocumentForSnapshot(
            snapshot,
            'RE-2026-0042',
            escapeHtml,
            createInvoicePdfDateFormatter(snapshot),
            resolveInvoicePdfLayoutContext(snapshot),
          );
          return /<table>[\s\S]*?<\/table>/.exec(html)?.[0] ?? '';
        },
      ],
    ])(
      'shows no VAT rate or USt column on MARGIN_SCHEME lines (%s)',
      (_name, render) => {
        const snapshot = createV2Snapshot();
        snapshot.tax_mode = 'MARGIN_SCHEME';
        snapshot.items[0].tax_rate = '20.00';

        const table = render(snapshot);
        expect(table).toContain('Inspektion inkl. Ölwechsel');
        expect(table).not.toMatch(/20([.,]00)?\s?%/);
        expect(table).not.toContain('USt');
      },
    );

    it('does not add German discount copy to legacy v1 snapshots', () => {
      const snapshot = createSnapshot();
      snapshot.items[0].line_discount_type = 'PERCENTAGE';
      snapshot.items[0].line_discount_value = '10.00';

      const html = buildInvoiceItemsTable(snapshot, escapeHtml);
      expect(html).toContain('Oil change service');
      expect(html).not.toContain('Rabatt');
    });
  });

  describe('buildInvoiceTotalsSection', () => {
    it('renders standard tax breakdown', () => {
      const html = buildInvoiceTotalsSection(createSnapshot(), escapeHtml);
      expect(html).toContain('Net:');
      expect(html).toContain('Tax:');
      expect(html).toContain('Gross:');
      expect(html).toContain('120.00');
    });

    it('renders German totals with per-rate VAT buckets for v2 standard invoices', () => {
      const html = buildInvoiceTotalsSection(createV2Snapshot(), escapeHtml);
      expect(html).toContain('Umsatzsteuer-Aufschlüsselung');
      expect(html).toContain('20 % USt (Netto €\u00A0250,00):');
      expect(html).toContain('Netto:');
      expect(html).toContain('Umsatzsteuer:');
      expect(html).toContain('Brutto:');
      expect(html).toContain('€\u00A0300,00');
      expect(html).not.toContain('cost_basis');
      expect(html).not.toContain('margin_tax');
    });

    it('renders multiple VAT rate buckets for multi-rate v2 invoices', () => {
      const snapshot = createV2Snapshot();
      snapshot.tax_breakdown = [
        { rate: '20.00', net: '200.00', tax: '40.00', gross: '240.00' },
        { rate: '19.00', net: '100.00', tax: '19.00', gross: '119.00' },
      ];
      snapshot.total_net = '300.00';
      snapshot.total_tax = '59.00';
      snapshot.total_gross = '359.00';

      const html = buildInvoiceTotalsSection(snapshot, escapeHtml);
      expect(html).toContain('20 % USt (Netto €\u00A0200,00):');
      expect(html).toContain('19 % USt (Netto €\u00A0100,00):');
      expect(html).toContain('€\u00A0359,00');
    });

    it('renders margin scheme legal notice when tax_mode is MARGIN_SCHEME', () => {
      const snapshot = createV2Snapshot();
      snapshot.tax_mode = 'MARGIN_SCHEME';
      snapshot.total_tax = '0.00';
      const html = buildInvoiceTotalsSection(snapshot, escapeHtml);
      expect(html).toContain(MARGIN_SCHEME_LEGAL_NOTES.DE);
      expect(html).toContain('§ 25a UStG');
      expect(html).toContain('Gebrauchtgegenstände/Sonderregelung');
      expect(html).not.toContain('§ 24 UStG');
      expect(html).not.toContain('Net:');
      expect(html).not.toContain('Umsatzsteuer-Aufschlüsselung');
    });

    it('renders only gross total and country margin note for builder-driven v2 margin invoices', () => {
      const v2Snapshot = buildInvoiceSnapshotV2({
        invoice: {
          id: 'inv-margin',
          tenant_id: 'tenant-1',
          invoice_number: 'RE-2026-0099',
          draft_number: 'RE-D-99',
          draft_number_seq: 99,
          customer_id: 'cust-1',
          vehicle_id: 'veh-1',
          sales_order_id: null,
          workshop_order_id: null,
          vehicle_sale_id: 'vs-1',
          site_id: 'site-1',
          legal_entity_id: 'le-1',
          tax_mode: InvoiceTaxMode.MARGIN_SCHEME,
          cost_bearer: 'CUSTOMER' as const,
          warranty_claim_id: null,
          status: InvoiceStatus.FINALIZED,
          date: new Date('2026-09-20T10:00:00.000Z'),
          date_day: new Date('2026-09-20T00:00:00.000Z'),
          due_date: new Date('2026-10-04T10:00:00.000Z'),
          due_date_manual: false,
          billing_round: 0,
          fully_credited_at: null,
          supply_date_from: new Date('2026-09-20T00:00:00.000Z'),
          supply_date_to: new Date('2026-09-20T00:00:00.000Z'),
          currency: 'EUR',
          global_discount_type: null,
          global_discount_value: null,
          total_net: new Prisma.Decimal('14500.00'),
          total_tax: new Prisma.Decimal('500.00'),
          total_gross: new Prisma.Decimal('15000.00'),
          notes: null,
          internal_notes: null,
          snapshot: null,
          pdf_storage_bucket: null,
          pdf_storage_key: null,
          pdf_generated_at: null,
          pdf_generation_error: null,
          pdf_archive_bucket: null,
          pdf_archive_key: null,
          pdf_archive_generation: null,
          pdf_archive_sha256: null,
          createdAt: new Date(),
          updatedAt: new Date(),
          items: [],
          customer: customerRow(createV2Snapshot().customer),
          vehicle: vehicleRow(createV2Snapshot().vehicle!),
        },
        seller: {
          id: 'le-1',
          tenant_id: 'tenant-1',
          is_active: true,
          rksv_mode: RksvMode.OFF,
          createdAt: new Date(),
          updatedAt: new Date(),
          ...createV2Snapshot().seller!,
          seller_contact_name: null,
          electronic_address: null,
          electronic_address_scheme: null,
          payment_means_code: null,
          payment_terms_days: 14,
          payment_terms_text: 'Zahlbar innerhalb von 14 Tagen ohne Abzug.',
          shop_supplies_enabled: false,
          shop_supplies_percent: null,
          shop_supplies_base: 'BOTH' as const,
          shop_supplies_cap_net: null,
          shop_supplies_revenue_group: null,
          loaner_driver_retention_months: null,
        },
        siteId: 'site-1',
        legalEntityId: 'le-1',
        lineAllocations: [
          {
            id: 'line-margin',
            description: '2019 BMW 320d VIN WBA8E9G50JNU12345',
            quantity: new Prisma.Decimal('1.000'),
            unitPrice: new Prisma.Decimal('15000.00'),
            taxRate: new Prisma.Decimal('20.00'),
            lineDiscountType: null,
            lineDiscountValue: null,
            revenueGroupName: 'Vehicle used (margin)',
            accountingAllocation: {
              profileCode: 'ACP-DATEV-DE-EUR-1',
              profileVersion: 1,
              sourceCategoryKey: 'vehicle_margin',
              sourceCategoryLabel: 'Vehicle margin scheme',
              revenueAccount: '8600',
              debtorAccount: '1000',
              taxMode: 'MARGIN_SCHEME',
              taxRate: '0.00',
              taxTreatment: 'automatic',
              buKey: null,
              countryIso: 'DE',
              currency: 'EUR',
            },
          },
        ],
        margin: {
          cost_basis: '12000.00',
          margin_tax: '500.00',
          tax_rate: '20.00',
          calculation_profile: 'vehicle-margin-v1',
        },
      });
      const snapshot = toRenderableInvoiceSnapshot(
        v2Snapshot,
        'RE-2026-0099',
        'inv-margin',
      );

      expect(snapshot).not.toBeNull();
      const html = buildInvoiceTotalsSection(snapshot!, escapeHtml);
      expect(html).toContain('Brutto:');
      expect(html).toContain('€\u00A015.000,00');
      expect(html).toContain('§ 25a UStG');
      expect(html).toContain('Gebrauchtgegenstände/Sonderregelung');
      expect(html).toContain(MARGIN_SCHEME_LEGAL_NOTES.DE);
      expect(html).not.toContain('§ 24 UStG');
      expect(html).not.toContain('Umsatzsteuer-Aufschlüsselung');
      expect(html).not.toContain('Netto:');
      expect(html).not.toContain('Umsatzsteuer:');
      expect(html).not.toContain('18000.00');
      expect(html).not.toContain('3000.00');
      expect(html).not.toContain('cost_basis');
      expect(html).not.toContain('margin_tax');
    });

    it('uses Austrian margin wording for AT v2 margin invoices', () => {
      const snapshot = createV2Snapshot();
      snapshot.tax_mode = 'MARGIN_SCHEME';
      snapshot.seller = {
        ...snapshot.seller!,
        country_iso: 'AT',
      };

      const html = buildInvoiceTotalsSection(snapshot, escapeHtml);
      expect(html).toContain(MARGIN_SCHEME_LEGAL_NOTES.AT);
      expect(html).toContain('§ 24 UStG 1994');
      expect(html).not.toContain('§ 25a');
      expect(html).not.toContain(MARGIN_SCHEME_LEGAL_NOTES.DE);
      expect(html).not.toContain('margin_tax');
      expect(html).not.toContain('cost_basis');
    });
  });

  describe('buildInvoiceTaxBreakdownSection', () => {
    it('returns empty string when tax_breakdown is absent', () => {
      const snapshot = createSnapshot();
      expect(buildInvoiceTaxBreakdownSection(snapshot, escapeHtml)).toBe('');
    });

    it('returns empty string for margin-scheme invoices', () => {
      const snapshot = createV2Snapshot();
      snapshot.tax_mode = 'MARGIN_SCHEME';
      expect(buildInvoiceTaxBreakdownSection(snapshot, escapeHtml)).toBe('');
    });

    it('renders per-rate buckets for v2 standard invoices', () => {
      const html = buildInvoiceTaxBreakdownSection(
        createV2Snapshot(),
        escapeHtml,
      );
      expect(html).toContain('Umsatzsteuer-Aufschlüsselung');
      expect(html).toContain('20 % USt (Netto €\u00A0250,00):');
      expect(html).toContain('€\u00A050,00');
    });

    it('AUT-1087 S4/Anti-criterion 2: renders frozen pre-change snapshot totals unchanged (6,00) and new per-rate totals (6,01)', () => {
      const legacyFrozen = createV2Snapshot();
      legacyFrozen.tax_breakdown = [
        { rate: '20.00', net: '30.06', tax: '6.00', gross: '36.06' },
      ];
      legacyFrozen.total_net = '30.06';
      legacyFrozen.total_tax = '6.00';
      legacyFrozen.total_gross = '36.06';

      const legacyHtml = buildInvoiceTotalsSection(legacyFrozen, escapeHtml);
      expect(legacyHtml).toContain('€\u00A06,00');
      expect(legacyHtml).toContain('€\u00A036,06');
      expect(legacyHtml).not.toContain('€\u00A06,01');

      const perRate = createV2Snapshot();
      perRate.tax_breakdown = [
        { rate: '20.00', net: '30.06', tax: '6.01', gross: '36.07' },
      ];
      perRate.total_net = '30.06';
      perRate.total_tax = '6.01';
      perRate.total_gross = '36.07';

      const perRateHtml = buildInvoiceTotalsSection(perRate, escapeHtml);
      expect(perRateHtml).toContain('20 % USt (Netto €\u00A030,06):');
      expect(perRateHtml).toContain('€\u00A06,01');
      expect(perRateHtml).toContain('€\u00A036,07');
    });
  });

  describe('resolveMarginSchemeLegalNote', () => {
    it('returns German wording for DE sellers', () => {
      expect(resolveMarginSchemeLegalNote('DE')).toBe(
        MARGIN_SCHEME_LEGAL_NOTES.DE,
      );
    });

    it('returns Austrian wording for AT sellers', () => {
      expect(resolveMarginSchemeLegalNote('AT')).toBe(
        MARGIN_SCHEME_LEGAL_NOTES.AT,
      );
    });

    it('throws for unsupported seller countries', () => {
      expect(() => resolveMarginSchemeLegalNote(undefined)).toThrow();
      expect(() => resolveMarginSchemeLegalNote('CH')).toThrow();
    });
  });

  describe('buildInvoiceNotesSection', () => {
    it('renders notes when present', () => {
      const html = buildInvoiceNotesSection(createSnapshot(), escapeHtml);
      expect(html).toContain('Payment within 14 days');
    });

    it('returns empty string when notes are null', () => {
      const snapshot = createSnapshot();
      snapshot.notes = null;
      expect(buildInvoiceNotesSection(snapshot, escapeHtml)).toBe('');
    });

    it('uses German notes label for v2 snapshots', () => {
      const html = buildInvoiceNotesSection(createV2Snapshot(), escapeHtml);
      expect(html).toContain('Anmerkungen');
      expect(html).toContain('Bitte überweisen.');
    });
  });

  const createCreditNoteSnapshot = (
    creditTitle: 'Stornorechnung' | 'Rechnungskorrektur',
  ): InvoiceSnapshot => ({
    ...createV2Snapshot(),
    document_kind: 'CREDIT_NOTE',
    credit_title: creditTitle,
    original_document: {
      id: 'invoice-1',
      number: 'RE-2026-0042',
      date: '2026-09-21',
      reason: 'Wrong quantity billed',
      snapshot_version: 2,
    },
  });

  describe('credit note PDF layout', () => {
    it('renders Stornorechnung title for full credit notes', () => {
      const snapshot = createCreditNoteSnapshot('Stornorechnung');
      const header = buildInvoiceHeader('CN-2026-0001', escapeHtml, snapshot);

      expect(header).toContain('<h1>Stornorechnung</h1>');
      expect(header).not.toContain('Gutschrift');
      expect(header).not.toContain('Rechnungskorrektur');
    });

    it('renders Rechnungskorrektur title for partial credit notes', () => {
      const snapshot = createCreditNoteSnapshot('Rechnungskorrektur');
      const header = buildInvoiceHeader('CN-2026-0002', escapeHtml, snapshot);

      expect(header).toContain('<h1>Rechnungskorrektur</h1>');
      expect(header).toContain('CN-2026-0002 · zu Rechnung RE-2026-0042');
      expect(header).not.toContain('Gutschrift');
      expect(header).not.toContain('Stornorechnung');
    });

    it('renders original invoice reference with number and date', () => {
      const snapshot = createCreditNoteSnapshot('Rechnungskorrektur');
      const html = buildCreditNoteOriginalReferenceSection(
        snapshot,
        escapeHtml,
        formatGermanDate,
      );

      expect(html).toContain('Bezug zur Originalrechnung');
      expect(html).toContain('RE-2026-0042');
      expect(html).toContain('21.09.2026');
      expect(html).toContain('Wrong quantity billed');
    });

    it('uses credit note title in footer template', () => {
      const snapshot = createCreditNoteSnapshot('Stornorechnung');
      const footer = buildInvoiceFooterTemplate(
        'CN-2026-0001',
        escapeHtml,
        snapshot,
      );

      expect(footer).toContain('Stornorechnung CN-2026-0001');
      expect(footer).not.toContain('Gutschrift');
    });

    it('uses localized German page labels in the shared footer', () => {
      const snapshot = {
        ...createCreditNoteSnapshot('Stornorechnung'),
        document_locale: 'de' as const,
        format_locale: 'de-AT' as const,
        translation_bundle_version: I18N_TRANSLATION_BUNDLE_VERSION,
        legal_text_version: null,
      };
      const footer = buildInvoiceFooterTemplate(
        'CN-2026-0001',
        escapeHtml,
        snapshot,
      );

      expect(footer).toContain('Seite <span class="pageNumber"></span> von');
      expect(footer).not.toMatch(/Page <span class="pageNumber"/);
    });
  });

  describe('buildInvoiceHtmlDocument', () => {
    it('assembles complete legacy invoice HTML document', () => {
      const html = buildInvoiceHtmlDocument(
        createSnapshot(),
        'RE-2026-0001',
        escapeHtml,
        formatDate,
      );
      expect(html).toContain('<!DOCTYPE html>');
      expect(html).toContain('<h1>Invoice</h1>');
      expect(html).toContain('RE-2026-0001');
    });

    it('keeps v1 customer and meta in the same header flex row', () => {
      const html = buildInvoiceHtmlDocument(
        createSnapshot(),
        'RE-2026-0001',
        escapeHtml,
        formatDate,
      );

      expect(html).toMatch(
        /display: flex; justify-content: space-between;[\s\S]*Bill to:[\s\S]*Invoice Number:/,
      );
      expect(html).not.toContain('Rechnungsempfänger');
    });

    it('assembles DACH Rechnung document from v2 snapshot without internal fields', () => {
      const html = buildInvoiceHtmlDocument(
        createV2Snapshot(),
        'RE-2026-0042',
        escapeHtml,
        formatGermanDate,
      );
      expect(html).toContain('<h1>Rechnung</h1>');
      expect(html).toContain('E2E GmbH');
      expect(html).toContain('Kunden AG');
      expect(html).toContain('Zahlungsbedingungen:');
      expect(html).not.toContain('accounting_allocation');
      expect(html).not.toContain('cost_basis');
      expect(html).not.toContain('Service');
    });

    it('keeps multi-page table header group for long item lists', () => {
      const snapshot = createV2Snapshot();
      snapshot.items = Array.from({ length: 40 }, (_, index) => ({
        description: `Position ${index + 1}`,
        quantity: '1.000',
        unit_price: '10.00',
        tax_rate: '20.00',
        line_discount_type: null,
        line_discount_value: null,
        line_total: '12.00',
        revenue_group_name: 'Internal Group',
      }));

      const html = buildInvoiceHtmlDocument(
        snapshot,
        'RE-2026-0099',
        escapeHtml,
        formatGermanDate,
      );

      expect(html).toContain('display: table-header-group');
      expect(html).toContain('Position 40');
      expect(html).not.toContain('Internal Group');
    });
  });

  // AUT-2954: older documents keep the legacy layout; both must name the two references.
  it.each([
    ['legacy', undefined],
    ['localized', I18N_TRANSLATION_BUNDLE_VERSION],
  ])(
    'names credit note and invoice on a reversal document (%s layout)',
    (_layout, bundleVersion) => {
      const snapshot: InvoiceSnapshot = {
        ...createV2Snapshot(),
        document_kind: 'CREDIT_NOTE',
        credit_title: 'Storno der Gutschrift',
        original_document: {
          id: 'invoice-1',
          number: 'RE-2026-0042',
          date: '2026-09-20',
          reason: 'Irrtum',
          snapshot_version: 2,
        },
        reversed_credit_note: { number: 'GS-2026-0007', date: '2026-09-21' },
        ...(bundleVersion
          ? {
              display_language: 'de' as const,
              document_locale: 'de' as const,
              format_locale: 'de-AT' as const,
              translation_bundle_version: bundleVersion,
            }
          : {}),
      };
      const ctx = resolveInvoicePdfLayoutContext(snapshot);
      expect(ctx === null).toBe(!bundleVersion);

      const html = buildInvoiceHtmlDocumentForSnapshot(
        snapshot,
        'ST-GS-2026-0001',
        escapeHtml,
        createInvoicePdfDateFormatter(snapshot),
        ctx,
      );

      expect(html).toContain('Storno der Gutschrift');
      expect(html).toContain('GS-2026-0007');
      expect(html).toContain('RE-2026-0042');
    },
  );
});
