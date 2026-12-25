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
