import { beforeAll, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { LegalEntityCountry } from '@prisma/client';
import { I18N_TRANSLATION_BUNDLE_VERSION } from '../common/i18n/display-language.js';
import {
  inspectPdf,
  installTypst,
  textRuns,
  logoPng,
} from '../pdf-typst/typst-pdf.spec.support.js';
import { TypstRenderer } from '../pdf-typst/typst-renderer.js';
import { buildInvoiceDocument } from './invoice-pdf.document.js';
import { InvoicePdfRenderer } from './invoice-pdf.renderer.js';
import type { InvoiceSnapshot } from './invoice-snapshot.js';
import type { InvoiceSnapshotV2Seller } from './invoice-snapshot-v2.js';

const TENANT = 'tenant-a';

const seller = (
  country: LegalEntityCountry = LegalEntityCountry.DE,
): InvoiceSnapshotV2Seller => ({
  name: 'E2E GmbH',
  country_iso: country,
  address_street: 'Hauptstraße 1',
  address_line2: null,
  address_zip: '10115',
  address_city: 'Berlin',
  tax_number: '27/123/45678',
  vat_id: 'DE123456789',
  iban: 'DE02120300000000202051',
  bic: 'BYLADEM1001',
  bank_name: 'Testbank',
  email: 'office@example.test',
  phone: '+49 30 1234',
  registration_number: 'HRB 1',
  registration_court: 'AG Berlin',
  representatives: 'Ada Example',
});

/** Pre-localisation snapshot of schema 1: no seller, English wording. */
const legacy = (): InvoiceSnapshot => ({
  id: 'invoice-1',
  invoice_number: 'RE-2026-0001',
  date: '2026-04-07',
  due_date: '2026-04-14',
  total_net: '100.00',
  total_tax: '20.00',
  total_gross: '120.00',
  notes: 'Test note',
  tax_mode: 'STANDARD',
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
    address_zip: '1010',
    address_country: null,
  },
  vehicle: null,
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
  snapshot_created_at: '2026-04-07T12:00:00.000Z',
});

const dach = (overrides: Partial<InvoiceSnapshot> = {}): InvoiceSnapshot => ({
  ...legacy(),
  schema_version: 2,
  seller: seller(),
  supply_date_from: '2026-04-01',
  supply_date_to: '2026-04-03',
  payment_terms: { days: 14, text: 'Zahlbar innerhalb von 14 Tagen.' },
  currency: 'EUR',
  tax_breakdown: [
    { rate: '20.00', net: '100.00', tax: '20.00', gross: '120.00' },
  ],
  ...overrides,
});

const localized = (
  locale: 'de' | 'en',
  overrides: Partial<InvoiceSnapshot> = {},
): InvoiceSnapshot =>
  dach({
    translation_bundle_version: I18N_TRANSLATION_BUNDLE_VERSION,
    document_locale: locale,
    format_locale: 'de-AT',
    legal_text_version: 'legal-de-v1',
    ...overrides,
  });

const branded = (): InvoiceSnapshot => ({
  ...localized('de'),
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
      header_text: 'Workshop & North',
      footer_text: 'Wien',
    },
    logo: {
      asset_id: 'asset-1',
      bucket: 'private-bucket',
      key: 'private/logo.png',
      generation: '17',
      sha256: createHash('sha256').update(logoPng).digest('hex'),
      mime_type: 'image/png',
      width: 120,
      height: 40,
    },
    resolved_at: '2026-04-07T12:00:00.000Z',
  },
});

const creditNote = (): InvoiceSnapshot =>
  localized('de', {
    document_kind: 'CREDIT_NOTE',
    invoice_number: 'GS-2026-0001',
    original_document: {
      id: 'invoice-0',
      number: 'RE-2026-0000',
      date: '2026-03-30',
      reason: 'Teilgutschrift Arbeitszeit',
      snapshot_version: 2,
    },
  });

/** The blocks as searchable text, with non-breaking spaces written as spaces. */
const blocksOf = (snapshot: InvoiceSnapshot) =>
  JSON.stringify(
    buildInvoiceDocument(snapshot, { tenantId: TENANT }).snapshot.blocks,
  ).replace(/\u00a0/g, ' ');

/** Above the footer: the unbranded bottom margin of 22 mm. */
const BOTTOM_MARGIN_PT = (22 / 25.4) * 72;

describe('buildInvoiceDocument', () => {
  it('keeps the historical English wording of a schema 1 snapshot', () => {
    const blocks = blocksOf(legacy());

    for (const label of ['Bill to', 'Invoice Number:', 'Unit Price', 'Tax:']) {
      expect(blocks).toContain(label);
    }
    expect(blocks).not.toContain('Rechnungsempfänger');
  });

  it('names no recipient on a sale without customer data (AUT-3368)', () => {
    const snapshot = dach();

    const blocks = blocksOf({
      ...snapshot,
      customer: { ...snapshot.customer, walk_in: true },
    });

    expect(blocks).not.toContain('Rechnungsempfänger');
    for (const text of ['E2E GmbH', snapshot.invoice_number!]) {
      expect(blocks).toContain(text);
    }
  });

  it('writes the German DACH wording with seller, supply period, terms and VAT buckets', () => {
    const blocks = blocksOf(dach());

    for (const text of [
      'Rechnungsempfänger',
      'E2E GmbH',
      'Steuernummer: 27/123/45678',
      'IBAN: DE02120300000000202051',
      'Registergericht: AG Berlin',
      'Handelsregisternummer: HRB 1',
      'Leistungszeitraum:',
      'Zahlbar innerhalb von 14 Tagen.',
      'Umsatzsteuer-Aufschlüsselung',
      '20 % USt (Netto € 100,00):',
    ]) {
      expect(blocks).toContain(text);
    }
  });

  it('calls the register of an Austrian seller Firmenbuch (AUT-3417)', () => {
    const blocks = blocksOf(
      dach({
        seller: {
          ...seller(LegalEntityCountry.AT),
          registration_number: 'FN 123456a',
          registration_court: 'Handelsgericht Wien',
        },
      }),
    );

    expect(blocks).toContain('Firmenbuchgericht: Handelsgericht Wien');
    expect(blocks).toContain('Firmenbuchnummer: FN 123456a');
    expect(blocks).not.toContain('Handelsregisternummer');
  });

  it('writes the register of a German seller in the document language (AUT-3417)', () => {
    const blocks = blocksOf(localized('en'));

    expect(blocks).toContain('Register court: AG Berlin');
    expect(blocks).toContain('Commercial register no.: HRB 1');
  });

  it('shows gross and the statutory note, never net or tax, under the margin scheme', () => {
    const blocks = blocksOf(dach({ tax_mode: 'MARGIN_SCHEME' }));

    expect(blocks).toContain('§ 25a UStG');
    expect(blocks).toContain('Brutto:');
    expect(blocks).not.toContain('Netto:');
    expect(blocks).not.toContain('Umsatzsteuer');
  });

  it.each([
    ['with a trade-in', true],
    ['without a trade-in', false],
  ])('AUT-3583: shows the amount due below the gross %s', (_label, tradeIn) => {
    const blocks = JSON.stringify(
      blocksOf(
        dach({
          tax_mode: 'MARGIN_SCHEME',
          ...(tradeIn
            ? {
                in_kind_offset: {
                  description: '2016 Skoda Octavia',
                  amount: '27.00',
                },
              }
            : {}),
        }),
      ),
    );

    for (const text of [
      'Anrechnung Inzahlungnahme: 2016 Skoda Octavia',
      'Zahlbetrag',
      '93,00',
    ]) {
      expect(blocks.includes(text)).toBe(tradeIn);
    }
  });

  it('omits the margin note on a standard invoice', () => {
    expect(blocksOf(dach())).not.toContain('§ 25a');
  });

  it('adds discounts, rounding, vehicle and ordering customer', () => {
    const snapshot = localized('en', {
      rounding_amount: '0.01',
      vehicle: {
        make: 'VW',
        model: 'Golf',
        year: 2020,
        engine_code: null,
        vin: 'WVWZZZ1KZ00000001',
        plate: 'W-123AB',
      },
      ordering_customer: {
        type: 'COMPANY',
        company_name: 'Fleet AG',
        first_name: 'Grace',
        last_name: 'Hopper',
      },
    });
    snapshot.items[0].line_discount_type = 'PERCENTAGE';
    snapshot.items[0].line_discount_value = '10.00';

    const blocks = blocksOf(snapshot);

    for (const text of [
      'Service (Discount 10%)',
      'Rounding:',
      'VW Golf (2020)',
      'Plate: W-123AB',
      'VIN: WVWZZZ1KZ00000001',
      'Ordered by: Fleet AG',
    ]) {
      expect(blocks).toContain(text);
    }
  });

  it('adds the authoritative German notice to English documents only', () => {
    expect(blocksOf(localized('en'))).toContain('German version');
    expect(blocksOf(localized('de'))).not.toContain('maßgeblich');
  });

  it('references the original invoice on a credit note and drops due date and terms', () => {
    const blocks = blocksOf(creditNote());

    for (const text of [
      'Rechnungskorrektur',
      'zu Rechnung RE-2026-0000',
      'Bezug zur Originalrechnung',
      'Teilgutschrift Arbeitszeit',
      'Belegnummer:',
    ]) {
      expect(blocks).toContain(text);
    }
    expect(blocks).not.toContain('Fällig am');
    expect(blocks).not.toContain('Zahlbar innerhalb');
  });

  it('uses the frozen letterhead and logo of a branded snapshot', () => {
    const document = buildInvoiceDocument(branded(), {
      tenantId: TENANT,
      logoPng,
    });

    expect(document.logoPng).toBe(logoPng);
    expect(document.snapshot.branding).toMatchObject({
      letterhead: true,
      tokens: { header_text: 'Workshop & North', header_band: 'primary' },
    });
  });

  it.each([
    ['a missing logo', undefined],
    ['other logo bytes', Buffer.from('other')],
  ])('fails closed on %s', (_label, bytes) => {
    expect(() =>
      buildInvoiceDocument(branded(), { tenantId: TENANT, logoPng: bytes }),
    ).toThrow('Frozen branding render inputs are unavailable.');
  });

  it('fails closed on a branded template version without frozen branding', () => {
    expect(() =>
      buildInvoiceDocument(
        { ...dach(), template_version: 'invoice-brand-v1' },
        { tenantId: TENANT },
      ),
    ).toThrow('Frozen branding render inputs are unavailable.');
  });

  it('cannot render a collective v3 snapshot without its deliveries', () => {
    const v3 = { ...dach(), schema_version: 3 } as unknown as InvoiceSnapshot;

    expect(() => buildInvoiceDocument(v3, { tenantId: TENANT })).toThrow(
      'Frozen branding render inputs are unavailable.',
    );
  });
});

describe('InvoicePdfRenderer with Typst', () => {
  let renderer: InvoicePdfRenderer;

  beforeAll(() => {
    installTypst();
    renderer = new InvoicePdfRenderer(new TypstRenderer());
  }, 180_000);

  const read = async (snapshot: InvoiceSnapshot, assets = {}) =>
    inspectPdf(await renderer.render(TENANT, snapshot, assets));

  const textOf = async (snapshot: InvoiceSnapshot, assets = {}) =>
    (await read(snapshot, assets)).pages.map((page) => page.text).join(' ');

  it.each(['de', 'en'] as const)(
    'AUT-4555: renders the NoVA explanation with characters the PDF font has (%s)',
    async (locale) => {
      const snapshot = localized(locale, {
        items: [
          {
            ...legacy().items[0],
            nova_details: {
              source: 'CALCULATOR',
              rate: 13,
              co2: 160,
              malus: '1800.00',
              deduction: '350.00',
            },
          },
        ],
      });
      await expect(textOf(snapshot)).resolves.toContain('CO2 160 g/km');
    },
  );

  it.each([
    ['schema 1', legacy(), ['Invoice', 'Bill to', 'Test note']],
    ['DACH v2 without bundle', dach(), ['Rechnung', 'Netto', 'Brutto']],
    ['German', localized('de'), ['Rechnungsempfänger', 'Umsatzsteuer']],
    ['English', localized('en'), ['Invoice recipient', 'German version']],
    [
      'margin scheme',
      dach({ tax_mode: 'MARGIN_SCHEME' }),
      ['§ 25a UStG', 'Brutto'],
    ],
    ['credit note', creditNote(), ['RE-2026-0000', 'GS-2026-0001']],
  ])('prints the %s document', async (_label, snapshot, expected) => {
    const text = await textOf(snapshot);

    for (const fragment of expected) {
      expect(text.toUpperCase()).toContain(fragment.toUpperCase());
    }
  });

  it('breaks long item lists and notes onto pages that repeat footer and table head', async () => {
    const snapshot = localized('de', {
      notes: `${'Langer Hinweistext zur Rechnung. '.repeat(100)}ENDE-DER-NOTIZ`,
      items: Array.from({ length: 70 }, (_, index) => ({
        ...legacy().items[0],
        description: `Position ${index + 1}`,
      })),
    });

    const { pages } = await read(snapshot);

    expect(pages.length).toBeGreaterThan(1);
    pages.forEach((page, index) => {
      expect(page.text).toContain(`Seite ${index + 1} von ${pages.length}`);
      expect(page.text).toContain('Rechnung RE-2026-0001');
    });
    expect(pages[1]?.text).toContain('Beschreibung');
    const all = pages.map((page) => page.text).join(' ');
    expect(all).toContain('Position 70');
    expect(all).toContain('ENDE-DER-NOTIZ');
  });

  it('continues one item description that is longer than a page', async () => {
    const description = `${'Sehr ausführliche Beschreibung der Arbeit. '.repeat(250)}ENDEDERPOSITION`;
    const snapshot = localized('de', {
      items: [{ ...legacy().items[0], description }],
    });

    const runs = await textRuns(await renderer.render(TENANT, snapshot, {}));

    const last = runs.find((run) => run.text.includes('ENDEDERPOSITION'));
    expect(last?.page).toBeGreaterThan(1);
    expect(last?.y).toBeGreaterThan(BOTTOM_MARGIN_PT);
    expect(runs.filter((run) => run.text.trim() && run.y < 0)).toEqual([]);
  });

  it.each([
    ['issued invoice', () => localized('de')],
    ['credit note', creditNote],
  ])(
    'still prints the %s whose frozen line holds an uncovered character',
    async (_kind, document) => {
      const items = [{ ...legacy().items[0], description: 'Tausch A → B' }];

      const text = await textOf({ ...document(), items });

      expect(text).toContain('Tausch A \uFFFD B');
    },
  );

  it.each([
    ['historical', () => dach({ invoice_number: 'GS-2026-0001' })],
    ['localized', creditNote],
  ])(
    'names the reversed credit note and its invoice on a %s reversal',
    async (_wording, base) => {
      const text = await textOf({
        ...base(),
        document_kind: 'CREDIT_NOTE',
        credit_title: 'Storno der Gutschrift',
        original_document: creditNote().original_document,
        reversed_credit_note: { number: 'GS-2026-0007', date: '2026-04-02' },
      });

      for (const expected of [
        'Storno der Gutschrift',
        'GS-2026-0007',
        'RE-2026-0000',
      ]) {
        expect(text).toContain(expected);
      }
    },
  );

  it('refuses the same character in a draft, which can still be corrected', async () => {
    const items = [{ ...legacy().items[0], description: 'Tausch A → B' }];

    await expect(
      renderer.render(TENANT, localized('de', { items }), {
        watermark: 'ENTWURF',
      }),
    ).rejects.toMatchObject({ status: 422 });
  });

  it('paints the letterhead of a branded invoice with its transparent logo', async () => {
    const { pages } = await read(branded(), { logoPng });

    expect(pages[0]?.images).toBe(1);
    expect(pages[0]?.text).toContain('Workshop & North');
    expect(pages[0]?.shapes.map((shape) => shape.fill)).toContain('#334155');
  });

  it('keeps markup in customer data as literal text', async () => {
    const hostile = '<script>alert(1)</script> #panic("x")';
    const snapshot = legacy();
    snapshot.customer.type = 'COMPANY';
    snapshot.customer.company_name = hostile;

    expect(await textOf(snapshot)).toContain(hostile);
  });
});

describe('fixed-price lines (AUT-4352)', () => {
  const line = (unitPrice: string) =>
    localized('de', {
      items: [
        {
          ...legacy().items[0],
          unit_price: unitPrice,
          is_fixed_price: true,
        },
      ],
    });

  it('says on the line that it has a fixed price or is free of charge', () => {
    expect(blocksOf(line('49.00'))).toContain('Service (Festpreis)');
    expect(blocksOf(line('0.00'))).toContain('Service (kostenlos)');
    expect(blocksOf(localized('de'))).not.toContain('Festpreis');
  });
});

describe('NoVA line (AUT-4555)', () => {
  const line = (
    nova_details: InvoiceSnapshot['items'][number]['nova_details'],
  ) =>
    blocksOf(
      localized('de', {
        items: [{ ...legacy().items[0], nova_details }],
      }),
    );

  it('shows rate, CO2 value, malus and deduction below a calculated amount', () => {
    const text = line({
      source: 'CALCULATOR',
      rate: 13,
      co2: 160,
      malus: '1800.00',
      deduction: '350.00',
    });
    expect(text).toMatch(/13[^"]*160[^"]*1\.800,00[^"]*350,00/);
  });

  it('shows only the source below a typed amount', () => {
    const text = line({ source: 'MANUAL', source_text: 'Finanzamt Linz' });
    expect(text).toContain('Finanzamt Linz');
    expect(text).not.toContain('CO₂');
  });
});
