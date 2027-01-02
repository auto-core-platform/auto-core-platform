import { describe, expect, it } from 'vitest';
import { I18N_TRANSLATION_BUNDLE_VERSION } from '../common/i18n/display-language.js';
import {
  CustomerType,
  DiscountType,
  InvoiceStatus,
  InvoiceTaxMode,
  Prisma,
  RksvMode,
} from '@prisma/client';
import { customerRow, vehicleRow } from './invoice-fixtures.spec.support.js';
import { isDachRechnungSnapshot } from './invoice-pdf.content.js';
import {
  buildTestInvoiceDocument,
  invoiceText,
} from './invoice-pdf.spec.support.js';
import { buildInvoiceSnapshotV2 } from './invoice-snapshot-v2.js';
import { toRenderableInvoiceSnapshot } from './invoice-snapshot-render.adapter.js';
import type { InvoiceSnapshot } from './invoice-snapshot.js';
import {
  MARGIN_SCHEME_LEGAL_NOTES,
  resolveMarginSchemeLegalNote,
} from './margin-scheme-legal-notes.js';

describe('invoice document sections', () => {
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

  const localized = (
    snapshot: InvoiceSnapshot,
    locale: 'de' | 'en',
  ): InvoiceSnapshot => ({
    ...snapshot,
    document_locale: locale,
    format_locale: 'de-AT',
    translation_bundle_version: I18N_TRANSLATION_BUNDLE_VERSION,
    legal_text_version: null,
  });

  const blocksOfType = <T extends string>(snapshot: InvoiceSnapshot, type: T) =>
    buildTestInvoiceDocument(snapshot).snapshot.blocks.filter(
      (block) => block.type === type,
    );

  it('prints order number and approval of the payer (AUT-4588)', () => {
    const snapshot = createV2Snapshot();
    snapshot.payer_reference = {
      order_number: 'PO-4588',
      approval_number: 'FR-77',
      approval_name: 'Herr Leasing',
    };

    const text = invoiceText(snapshot);

    expect(text).toContain('Bestellnummer: PO-4588');
    expect(text).toContain('Freigabe: FR-77 · Herr Leasing');
    expect(invoiceText(createV2Snapshot())).not.toContain('Bestellnummer');
  });

  it('prints the mandatory text of the tax case and none on a domestic invoice (AUT-3330)', () => {
    const snapshot = createV2Snapshot();
    snapshot.tax_case = { legal_text: 'Steuerfreie Ausfuhrlieferung' };

    expect(invoiceText(snapshot)).toContain('Steuerfreie Ausfuhrlieferung');
    expect(invoiceText(createV2Snapshot())).not.toContain('Ausfuhrlieferung');
  });

  it('prints a free line as free instead of an amount (AUT-4775)', () => {
    const snapshot = createSnapshot();
    snapshot.items = [
      {
        ...snapshot.items[0],
        unit_price: '0.00',
        line_total: '0.00',
        is_free_of_charge: true,
      },
    ];

    const text = invoiceText(snapshot);

    expect(text).toContain('Oil change service 1 – free of charge');
    expect(text).not.toContain('€0.00 €0.00');
  });

  it('treats only schema 2 snapshots with a seller as DACH invoices', () => {
    expect(isDachRechnungSnapshot(createV2Snapshot())).toBe(true);
    expect(isDachRechnungSnapshot(createSnapshot())).toBe(false);
  });

  it.each([
    ['AT', 'UID'],
    ['DE', 'USt-IdNr.'],
    ['CH', 'USt-IdNr.'],
    ['', 'USt-IdNr.'],
    [undefined, 'USt-IdNr.'],
    [null, 'USt-IdNr.'],
  ])('labels seller and customer VAT ids for country %o', (country, label) => {
    const snapshot = createV2Snapshot();
    snapshot.seller!.country_iso = country as never;

    const text = invoiceText(snapshot);

    expect(text).toContain(`${label}: DE123456789`);
    expect(text).toContain(`${label}: DE987654321`);
  });

  it('prints the frozen seller identity of a v2 invoice', () => {
    const text = invoiceText(createV2Snapshot());

    for (const expected of [
      'E2E GmbH',
      'Hauptstraße 1',
      '10115 Berlin',
      'Steuernummer: 27/123/45678',
      'IBAN: DE89370400440532013000',
    ]) {
      expect(text).toContain(expected);
    }
  });

  it('prints a schema 1 invoice without seller and with ISO dates', () => {
    const snapshot = createSnapshot();
    snapshot.customer.vat_id = 'ATU12345678';

    const text = invoiceText(snapshot);

    for (const expected of [
      'Invoice RE-2026-0001',
      'Bill to Ada Lovelace',
      'Teststraße 1 1010 Wien',
      'VAT ID: ATU12345678',
      'Date: 2026-04-07',
      'Due Date: 2026-04-14',
      'Oil change service 1 €100.00 €100.00',
      'Net: €100.00 Tax: €20.00 Gross: €120.00',
      'Payment within 14 days',
    ]) {
      expect(text).toContain(expected);
    }
    expect(text).not.toContain('Rechnungsempfänger');
    expect(text).not.toContain('UID:');
  });

  describe('AUT-2642 customer country line', () => {
    const recipient = (country: string, locale: 'de' | 'en') => {
      const snapshot = createV2Snapshot();
      snapshot.seller!.country_iso = 'AT';
      snapshot.customer.address_country = country;
      return localized(snapshot, locale);
    };

    it('prints no country for a customer in the seller country', () => {
      expect(invoiceText(recipient('AT', 'de'))).toContain(
        '80331 München UID: DE987654321',
      );
    });

    it.each([
      ['de', 'Deutschland'],
      ['en', 'Germany'],
    ] as const)('prints the %s country name abroad', (locale, name) => {
      expect(invoiceText(recipient('DE', locale))).toContain(
        `80331 München ${name}`,
      );
    });

    it('never changes free text and leaves the snapshot untouched', () => {
      const snapshot = recipient('Schweiz (CH)', 'de');
      const before = JSON.stringify(snapshot);
      expect(invoiceText(snapshot)).toContain('80331 München Schweiz (CH)');
      expect(JSON.stringify(snapshot)).toBe(before);
    });
  });

  it('prints the company name of a company customer', () => {
    const snapshot = createSnapshot();
    snapshot.customer.type = 'COMPANY';
    snapshot.customer.company_name = 'Ada Corp';

    expect(invoiceText(snapshot)).toContain('Ada Corp');
  });

  it('prints German dates, supply period and payment terms on v2 invoices', () => {
    const text = invoiceText(createV2Snapshot());

    for (const expected of [
      'Rechnungsnummer: RE-2026-0042',
      'Rechnungsdatum: 20.09.2026',
      'Fällig am: 04.10.2026',
      'Leistungszeitraum: 18.09.2026 – 20.09.2026',
      'Zahlungsbedingungen: Zahlbar innerhalb von 14 Tagen ohne Abzug.',
      'Anmerkungen Bitte überweisen.',
    ]) {
      expect(text).toContain(expected);
    }
  });

  it('omits the vehicle section without a vehicle', () => {
    const snapshot = createSnapshot();
    snapshot.vehicle = null;

    const text = invoiceText(snapshot);

    expect(text).not.toContain('Plate:');
    expect(text).not.toContain('VIN:');
  });

  it.each([
    [
      'schema 1',
      createSnapshot,
      ['VW Golf (2020)', 'Plate: W-1234X', 'VIN: WVWZZZ1234567890'],
    ],
    [
      'v2',
      createV2Snapshot,
      ['Fahrzeug', 'Kennzeichen: M-AB 1234', 'FIN: WBA8E9G50JNU12345'],
    ],
  ])('prints the vehicle of a %s invoice', (_label, snapshot, expected) => {
    const text = invoiceText(snapshot());

    for (const fragment of expected) expect(text).toContain(fragment);
  });

  it('AUT-1882: omits an unknown year and empty make/model instead of printing 0', () => {
    const snapshot = createSnapshot();
    snapshot.vehicle = { ...snapshot.vehicle!, make: '', model: '', year: 0 };

    const text = invoiceText(snapshot);

    expect(text).not.toContain('(0)');
    expect(text).not.toMatch(/ 0 Plate/);
  });

  it('prints German headers and the line discount without internal fields', () => {
    const text = invoiceText(createV2Snapshot());

    expect(text).toContain('Beschreibung Menge Einzelpreis Gesamt');
    expect(text).toContain(
      'Inspektion inkl. Ölwechsel (Rabatt 10%) 1,25 € 200,00 € 270,00',
    );
    expect(text).not.toContain('Service');
    expect(text).not.toContain('8400');
  });

  it('adds no German discount wording to a schema 1 invoice', () => {
    const snapshot = createSnapshot();
    snapshot.items[0].line_discount_type = 'PERCENTAGE';
    snapshot.items[0].line_discount_value = '10.00';

    const text = invoiceText(snapshot);

    expect(text).toContain('Oil change service');
    expect(text).not.toContain('Rabatt');
  });

  // AUT-1709: margin-scheme invoices show no VAT rate on their lines.
  it.each([
    ['frozen wording', (snapshot: InvoiceSnapshot) => snapshot],
    ['localized', (snapshot: InvoiceSnapshot) => localized(snapshot, 'de')],
  ])(
    'shows no VAT rate or USt column on MARGIN_SCHEME lines (%s)',
    (_name, prepare) => {
      const snapshot = createV2Snapshot();
      snapshot.tax_mode = 'MARGIN_SCHEME';

      const table = JSON.stringify(blocksOfType(prepare(snapshot), 'table'));

      expect(table).toContain('Inspektion inkl. Ölwechsel');
      expect(table).not.toMatch(/20([.,]00)?\s?%/);
      expect(table).not.toContain('USt');
    },
  );

  it('prints one VAT bucket per rate', () => {
    const snapshot = createV2Snapshot();
    snapshot.tax_breakdown = [
      { rate: '20.00', net: '200.00', tax: '40.00', gross: '240.00' },
      { rate: '19.00', net: '100.00', tax: '19.00', gross: '119.00' },
    ];
    snapshot.total_net = '300.00';
    snapshot.total_tax = '59.00';
    snapshot.total_gross = '359.00';

    const text = invoiceText(snapshot);

    expect(text).toContain('20 % USt (Netto € 200,00): € 40,00');
    expect(text).toContain('19 % USt (Netto € 100,00): € 19,00');
    expect(text).toContain('Brutto: € 359,00');
  });

  it('AUT-1087: prints frozen VAT totals as stored (6,00 and 6,01)', () => {
    for (const [tax, gross] of [
      ['6.00', '36.06'],
      ['6.01', '36.07'],
    ]) {
      const snapshot = createV2Snapshot();
      snapshot.tax_breakdown = [{ rate: '20.00', net: '30.06', tax, gross }];
      snapshot.total_net = '30.06';
      snapshot.total_tax = tax;
      snapshot.total_gross = gross;

      const text = invoiceText(snapshot);

      expect(text).toContain(
        `20 % USt (Netto € 30,06): € ${tax.replace('.', ',')}`,
      );
      expect(text).toContain(`Brutto: € ${gross.replace('.', ',')}`);
    }
  });

  it('prints only the gross total and the country margin note of a committed margin invoice', () => {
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
        show_parts_discount: null,
        non_revenue_total: new Prisma.Decimal(0),
        site_id: 'site-1',
        legal_entity_id: 'le-1',
        tax_mode: InvoiceTaxMode.MARGIN_SCHEME,
        cost_bearer: 'CUSTOMER' as const,
        warranty_claim_id: null,
        claim_group: null,
        discount_source_invoice_id: null,
        status: InvoiceStatus.FINALIZED,
        date: new Date('2026-09-20T10:00:00.000Z'),
        date_day: new Date('2026-09-20T00:00:00.000Z'),
        due_date: new Date('2026-10-04T10:00:00.000Z'),
        due_date_manual: false,
        billing_round: 0,
        fully_credited_at: null,
        tax_case: 'DOMESTIC',
        tax_case_evidence: null,
        supply_date_from: new Date('2026-09-20T00:00:00.000Z'),
        supply_date_to: new Date('2026-09-20T00:00:00.000Z'),
        currency: 'EUR',
        global_discount_type: null,
        global_discount_value: null,
        global_discount_target_gross: null,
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
        vat_taxation: null,
        at_core_value_taxation: false,
        freight_in_inventory_cost: true,
        print_service_advisor: false,
        repair_order_requirement: 'REMIND' as const,
        private_owner: false,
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
        small_amount_invoice_limit: null,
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
    const text = invoiceText(snapshot!);
    expect(text).toContain('Brutto:');
    expect(text).toContain('€ 15.000,00');
    expect(text).toContain('§ 25a UStG');
    expect(text).toContain('Gebrauchtgegenstände/Sonderregelung');
    expect(text).toContain(MARGIN_SCHEME_LEGAL_NOTES.DE);
    expect(text).not.toContain('§ 24 UStG');
    expect(text).not.toContain('Umsatzsteuer-Aufschlüsselung');
    expect(text).not.toContain('Netto:');
    expect(text).not.toContain('Umsatzsteuer:');
    expect(text).not.toContain('18.000,00');
    expect(text).not.toContain('3.000,00');
    expect(text).not.toContain('12.000,00');
    expect(text).not.toContain('cost_basis');
    expect(text).not.toContain('margin_tax');
  });

  it('uses Austrian margin wording for AT v2 margin invoices', () => {
    const snapshot = createV2Snapshot();
    snapshot.tax_mode = 'MARGIN_SCHEME';
    snapshot.seller = { ...snapshot.seller!, country_iso: 'AT' };

    const text = invoiceText(snapshot);

    expect(text).toContain(MARGIN_SCHEME_LEGAL_NOTES.AT);
    expect(text).toContain('§ 24 UStG 1994');
    expect(text).not.toContain('§ 25a');
    expect(text).not.toContain('Umsatzsteuer-Aufschlüsselung');
  });

  it('resolves the margin note per seller country and rejects others', () => {
    expect(resolveMarginSchemeLegalNote('DE')).toBe(
      MARGIN_SCHEME_LEGAL_NOTES.DE,
    );
    expect(resolveMarginSchemeLegalNote('AT')).toBe(
      MARGIN_SCHEME_LEGAL_NOTES.AT,
    );
    expect(() => resolveMarginSchemeLegalNote(undefined)).toThrow();
    expect(() => resolveMarginSchemeLegalNote('CH')).toThrow();
  });

  it('omits the notes section when notes are null', () => {
    const snapshot = createV2Snapshot();
    snapshot.notes = null;

    expect(invoiceText(snapshot)).not.toContain('Anmerkungen');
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

  it.each(['Stornorechnung', 'Rechnungskorrektur'] as const)(
    'titles a frozen credit note and its footer "%s"',
    (title) => {
      const document = buildTestInvoiceDocument({
        ...createCreditNoteSnapshot(title),
        invoice_number: 'CN-2026-0001',
      });

      expect(document.snapshot.blocks[0]).toEqual({
        type: 'title',
        text: title,
        aside: 'CN-2026-0001 · zu Rechnung RE-2026-0042',
      });
      expect(document.snapshot.footer.label).toBe(`${title} CN-2026-0001`);
    },
  );

  it('references the original invoice with number, date and reason', () => {
    const text = invoiceText(createCreditNoteSnapshot('Rechnungskorrektur'));

    expect(text).toContain('Bezug zur Originalrechnung');
    expect(text).toContain('RE-2026-0042 ');
    expect(text).toContain('21.09.2026 ');
    expect(text).toContain('Wrong quantity billed');
  });

  it('never prints internal revenue groups on long item lists', () => {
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

    const text = invoiceText(snapshot);

    expect(text).toContain('Position 40');
    expect(text).not.toContain('Internal Group');
  });
});
