import { createHash } from 'node:crypto';
import { I18N_TRANSLATION_BUNDLE_VERSION } from '../../common/i18n/display-language.js';
import {
  loadPdfLocaleJson,
  pdfLocaleString,
} from '../../common/i18n/pdf-locale-test-helpers.js';
import {
  inspectPdf,
  installTypst,
  logoPng,
} from '../../pdf-typst/typst-pdf.spec.support.js';
import { TypstRenderer } from '../../pdf-typst/typst-renderer.js';
import { buildKaufvertragDocument } from './kaufvertrag-pdf.document.js';
import { KaufvertragPdfRenderer } from './kaufvertrag-pdf.renderer.js';
import {
  buildKaufvertragSnapshot,
  type KaufvertragSnapshotInput,
} from './kaufvertrag-snapshot.js';

const TENANT = 'tenant-a';
const BASE_INPUT: KaufvertragSnapshotInput = {
  sale: {
    id: '00000000-0000-4000-8000-0000000000a1',
    sale_number: 'VS-2026-0001',
    sale_price_eur: '18500.00',
    contract_concluded_at: new Date('2026-10-02T00:00:00.000Z'),
    handed_over_at: new Date('2026-10-08T00:00:00.000Z'),
  },
  seller: {
    name: 'Demo Autohaus GmbH',
    country_iso: 'AT',
    address_street: 'Musterweg 1',
    address_line2: null,
    address_zip: '1010',
    address_city: 'Wien',
    tax_number: '123/4567',
    vat_id: 'ATU12345678',
    iban: null,
    bic: null,
    bank_name: null,
    email: null,
    phone: null,
    registration_number: 'FN 123456a',
    registration_court: 'Handelsgericht Wien',
    representatives: 'Max Mustermann',
  },
  buyer: {
    type: 'PRIVATE',
    company_name: null,
    first_name: 'Erika',
    last_name: 'Musterfrau',
    vat_id: null,
    address_street: 'Beispielgasse 2',
    address_zip: '4020',
    address_city: 'Linz',
    address_country: 'AT',
  },
  vehicle: {
    make: 'Demo',
    model: 'Compact 1.0',
    vin: 'DEMOVIN0000000001',
    hsn: '1234',
    tsn: 'ABC',
    color: 'Grau',
    mileage: 84500,
    first_registration_date: new Date('2020-10-08T00:00:00.000Z'),
  },
  warranty: {
    regime: 'CONSUMER_BASE',
    contractConcludedAt: new Date('2026-10-02T00:00:00.000Z'),
    handedOverAt: new Date('2026-10-08T00:00:00.000Z'),
    buyerIsConsumer: true,
    basePeriodYears: 2,
    presumptionPeriodYears: 1,
    baseEndsOn: new Date('2028-10-08T00:00:00.000Z'),
    presumptionEndsOn: new Date('2027-10-08T00:00:00.000Z'),
    ruleVersion: 'at-used-vehicle-vgg-2026-10-v2',
  },
  garantie: null,
  branding: {
    schema_version: 1,
    profile_id: null,
    profile_revision: 0,
    preset_id: 'standard-v1',
    font_id: 'acp-sans-v1',
    tokens: {
      primary_color: '#1d4ed8',
      secondary_color: '#e5e7eb',
      header_band: 'none',
      footer_band: 'none',
      header_text: 'Demo Autohaus',
      footer_text: 'Demo Autohaus GmbH',
    },
    logo: null,
    resolved_at: '2026-10-09T08:00:00.000Z',
  },
};

const english = () => ({
  ...buildKaufvertragSnapshot({ ...BASE_INPUT, documentLocale: 'en' }),
  document_locale: 'en' as const,
  format_locale: 'de-AT' as const,
  translation_bundle_version: I18N_TRANSLATION_BUNDLE_VERSION,
  legal_text_version: null,
});

/** Every printed string of the blocks in order, whitespace collapsed. */
function blockText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map(blockText).join(' ');
  if (!value || typeof value !== 'object') return '';
  return Object.entries(value)
    .filter(([key]) => key !== 'type' && key !== 'style')
    .map(([, child]) => blockText(child))
    .join(' ');
}

describe('Kaufvertrag document blocks', () => {
  const documentOf = (overrides: Partial<KaufvertragSnapshotInput> = {}) =>
    buildKaufvertragDocument(
      TENANT,
      buildKaufvertragSnapshot({ ...BASE_INPUT, ...overrides }),
      undefined,
      'DRAFT',
    ).snapshot;
  const textOf = (overrides: Partial<KaufvertragSnapshotInput> = {}) =>
    blockText(documentOf(overrides).blocks).replace(/\s+/g, ' ');
  const b2b = {
    ...BASE_INPUT.warranty,
    regime: 'B2B_PER_CONTRACT' as const,
    buyerIsConsumer: false,
    basePeriodYears: null,
    presumptionPeriodYears: null,
    baseEndsOn: null,
    presumptionEndsOn: null,
  };
  const company = {
    ...BASE_INPUT.buyer,
    type: 'COMPANY' as const,
    company_name: 'Beispiel GmbH',
  };

  it('states the two-year period and its computed end date for a consumer', () => {
    const text = textOf();

    expect(text).toContain('zwei Jahre ab Übergabe');
    expect(text).toContain(
      'Das Ende der Gewährleistungsfrist ist der 08.10.2028.',
    );
  });

  it('states the negotiated one-year period when it applies', () => {
    const text = textOf({
      warranty: {
        ...BASE_INPUT.warranty,
        regime: 'CONSUMER_SHORTENED',
        basePeriodYears: 1,
        baseEndsOn: new Date('2027-10-08T00:00:00.000Z'),
      },
    });

    expect(text).toContain('individuell auf ein Jahr ab Übergabe verkürzt');
    expect(text).toContain(
      'Das Ende der Gewährleistungsfrist ist der 08.10.2027.',
    );
    expect(text).not.toContain('zwei Jahre ab Übergabe');
  });

  it('states per-contract wording without an end date for a B2B buyer', () => {
    const text = textOf({ buyer: company, warranty: b2b });

    expect(text).toContain('Die Gewährleistung richtet sich nach dem Vertrag.');
    expect(text).not.toContain('Gewährleistungsfrist ist der');
    expect(text).not.toContain('Vermutungsfrist');
  });

  it('labels the buyer by the warranty regime, so party block and warranty section agree', () => {
    const consumerCompany = textOf({ buyer: company });
    expect(consumerCompany).toContain('Linz Verbraucher');
    expect(consumerCompany).not.toContain('Linz Unternehmer');

    const b2bPrivate = textOf({ warranty: b2b });
    expect(b2bPrivate).toContain('Linz Unternehmer');
    expect(b2bPrivate).not.toContain('Linz Verbraucher');
  });

  it('prints the presumption as a research note that is not legal advice', () => {
    const text = textOf();

    expect(text).toContain('Rechercheangabe');
    expect(text).toContain('keine Rechtsberatung');
    expect(text).toContain('Vermutungsfrist bis 08.10.2027');
  });

  it('adds the labelled Garantie only when configured, also on an EN contract', () => {
    const garantie = { months: 12, terms: '<script>alert("x")</script>' };

    for (const documentLocale of ['de', 'en'] as const) {
      const text = textOf({ garantie, documentLocale });
      expect(text).toContain('Freiwillige Garantie');
      expect(text).toContain('Dauer: 12 Monate ab Übergabe');
      expect(text).toContain('<script>alert("x")</script>');
    }
    expect(textOf()).not.toContain('Freiwillige Garantie');
  });

  it.each([
    ['a hex colour', '#1d4ed8', '#1d4ed8'],
    ['markup in place of a colour', 'red; } body {', '#1d4ed8'],
    ['a light accent colour', '#93c5fd', '#0f172a'],
  ])('resolves the primary colour from %s', (_label, value, expected) => {
    const snapshot = documentOf({
      branding: {
        ...BASE_INPUT.branding,
        tokens: { ...BASE_INPUT.branding.tokens, primary_color: value },
      },
    });

    expect(snapshot.branding.tokens.primary_color).toBe(expected);
  });
});

describe('Kaufvertrag document', () => {
  let renderer: KaufvertragPdfRenderer;

  beforeAll(() => {
    installTypst();
    renderer = new KaufvertragPdfRenderer(new TypstRenderer());
  }, 180_000);

  const render = async (
    snapshot: ReturnType<typeof buildKaufvertragSnapshot>,
    logo?: Buffer,
    saleStatus: 'DRAFT' | 'INVOICED' = 'DRAFT',
  ) => {
    const { pages } = await inspectPdf(
      await renderer.render(snapshot, {
        tenantId: TENANT,
        logoPng: logo,
        saleStatus,
      }),
    );
    return { pages, text: pages.map((page) => page.text).join(' ') };
  };

  it('prints parties, vehicle, price, statutory warranty and both signature fields', async () => {
    const de = loadPdfLocaleJson('de');
    const { text } = await render(buildKaufvertragSnapshot(BASE_INPUT));

    for (const expected of [
      pdfLocaleString(de, 'kaufvertrag.titleFull'),
      pdfLocaleString(de, 'kaufvertrag.makeModelLabel'),
      'VS-2026-0001',
      'Vertragsdatum 02.10.2026',
      'Demo Autohaus GmbH',
      'ATU12345678',
      'Handelsgericht Wien',
      'Erika Musterfrau',
      'DEMOVIN0000000001',
      '1234 / ABC',
      '84.500 km',
      '18.500,00 €',
      'zwei Jahre ab Übergabe',
      '08.10.2028',
      'Vermutungsfrist bis 08.10.2027',
      'Seite 1 von',
    ]) {
      expect(text).toContain(expected);
    }
    expect(text).not.toContain('Freiwillige Garantie'.toUpperCase());
  });

  it('prints the voluntary guarantee with long terms over several pages', async () => {
    const snapshot = buildKaufvertragSnapshot({
      ...BASE_INPUT,
      garantie: {
        months: 12,
        terms: Array.from(
          { length: 80 },
          (_, index) => `Bedingung ${index}: Verschleißteile ausgenommen.`,
        ).join('\n'),
      },
    });

    const { pages, text } = await render(snapshot);

    expect(pages.length).toBeGreaterThan(1);
    expect(text).toContain('FREIWILLIGE GARANTIE');
    expect(text).toContain('12 Monate ab Übergabe');
    expect(text).toContain('Bedingung 79');
  });

  it('prints English labels with the authoritative German notice and wording', async () => {
    const en = loadPdfLocaleJson('en');
    const { text } = await render(english());

    for (const key of [
      'kaufvertrag.titleFull',
      'kaufvertrag.makeModelLabel',
      'legal.authoritativeGermanNotice',
    ]) {
      expect(text).toContain(pdfLocaleString(en, key).slice(0, 40));
    }
    expect(text).toContain('Gewährleistung');
  });

  it('prints an invoiced sale with a substitute, but refuses the character in a draft', async () => {
    const snapshot = buildKaufvertragSnapshot({
      ...BASE_INPUT,
      garantie: { months: 12, terms: 'Verschleiß ≥ 3 mm' },
    });

    const { text } = await render(snapshot, undefined, 'INVOICED');

    expect(text).toContain('Verschleiß \uFFFD 3 mm');
    await expect(render(snapshot)).rejects.toMatchObject({ status: 422 });
  });

  it('uses the frozen logo and fails closed when its bytes differ', async () => {
    const snapshot = buildKaufvertragSnapshot({
      ...BASE_INPUT,
      branding: {
        ...BASE_INPUT.branding,
        logo: {
          asset_id: 'asset-1',
          bucket: 'brand',
          key: 'logo.png',
          generation: '1',
          sha256: createHash('sha256').update(logoPng).digest('hex'),
          mime_type: 'image/png',
          width: 200,
          height: 80,
        },
      },
    });

    const { pages } = await render(snapshot, logoPng);
    expect(pages[0]?.images).toBe(1);
    await expect(
      renderer.render(snapshot, {
        tenantId: TENANT,
        logoPng: Buffer.from('other'),
        saleStatus: 'DRAFT',
      }),
    ).rejects.toMatchObject({
      response: { code: 'BRAND_RENDER_INPUT_UNAVAILABLE' },
    });
  });

  it('keeps a long seller name within the header limits', () => {
    const snapshot = buildKaufvertragSnapshot({
      ...BASE_INPUT,
      seller: { ...BASE_INPUT.seller, name: 'A'.repeat(400) },
    });

    const document = buildKaufvertragDocument(
      TENANT,
      snapshot,
      undefined,
      'DRAFT',
    );

    expect(document.snapshot.branding.tokens.header_text.length).toBeLessThan(
      400,
    );
  });
});
