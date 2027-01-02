import { beforeAll, describe, expect, it } from 'vitest';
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
import { MARGIN_SCHEME_LEGAL_NOTES } from '../../invoices/margin-scheme-legal-notes.js';
import { buildKaufvertragDocument } from './kaufvertrag-pdf.document.js';
import { KaufvertragPdfRenderer } from './kaufvertrag-pdf.renderer.js';
import {
  buildKaufvertragSnapshot,
  type KaufvertragSnapshotInput,
} from './kaufvertrag-snapshot.js';
import type { KaufvertragContract } from './kaufvertrag-contract.js';
import { BASE_CONTRACT } from './kaufvertrag-contract.spec.support.js';

const TENANT = 'tenant-a';
type SpecInput = KaufvertragSnapshotInput & { contract: KaufvertragContract };

const BASE_INPUT: SpecInput = {
  contract: BASE_CONTRACT,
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
  const documentOf = (overrides: Partial<SpecInput> = {}) =>
    buildKaufvertragDocument(
      TENANT,
      buildKaufvertragSnapshot({ ...BASE_INPUT, ...overrides }),
      undefined,
      'DRAFT',
    ).snapshot;
  const textOf = (overrides: Partial<SpecInput> = {}) =>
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

  const shortened = {
    ...BASE_INPUT.warranty,
    regime: 'CONSUMER_SHORTENED' as const,
    basePeriodYears: 1,
    baseEndsOn: new Date('2027-10-08T00:00:00.000Z'),
  };
  const tradeIn = {
    make: 'Demo',
    model: 'Alt 1.2',
    vin: 'DEMOVIN0000000009',
    plate: 'W-DEMO1',
    mileage: 150000,
    value: '4000.00',
    loan_open: false,
    loan_bank: null,
    loan_amount: null,
    known_accidents: null,
    known_defects: 'Delle an der Tür',
    payoff: null,
  };
  const germany = (overrides: Partial<SpecInput> = {}) =>
    textOf({
      seller: { ...BASE_INPUT.seller, country_iso: 'DE' },
      contract: { ...BASE_CONTRACT, country: 'DE' },
      ...overrides,
    });

  it('states the two-year period, its end date and the extension after a repair (AT consumer)', () => {
    const text = textOf();

    expect(text).toContain('Die Basisfrist beträgt zwei Jahre ab Übergabe');
    expect(text).toContain('Basisfrist bis 08.10.2028');
    expect(text).toContain('vermutet, dass er schon bei der Übergabe');
    expect(text).toContain('verlängert sich die Frist einmal um ein Jahr');
    expect(text).not.toContain('Gesonderte Unterschrift');
    expect(text).not.toContain('Rechercheangabe');
    expect(text).not.toContain('Rechtsberatung');
  });

  it('omits the extension sentence for a contract before 01.10.2026', () => {
    const text = textOf({
      contract: { ...BASE_CONTRACT, improvement_extends: false },
    });

    expect(text).not.toContain('verlängert sich die Frist');
  });

  it('gives the agreed one-year period its own signature (AT)', () => {
    const text = textOf({ warranty: shortened });

    expect(text).toContain(
      'dass die Frist ein Jahr ab Übergabe beträgt, also bis 08.10.2027',
    );
    expect(text).toContain('mehr als ein Jahr vergangen');
    expect(text).toContain(
      'Gesonderte Unterschrift Käufer (Verkürzung auf ein Jahr)',
    );
    expect(text).not.toContain('(bekannte Mängel)');
  });

  it('gives known defects their own consent box and signature for a consumer', () => {
    const text = textOf({
      contract: { ...BASE_CONTRACT, known_defects: 'Kratzer am Heck' },
    });

    expect(text).toContain('Kratzer am Heck');
    expect(text).toContain('stimme ihnen ausdrücklich zu');
    expect(text).toContain('Gesonderte Unterschrift Käufer (bekannte Mängel)');
    expect(textOf()).toContain('keine bekannt');
  });

  it('keeps the full price and credits trade-in and deposit down to the amount due', () => {
    const text = textOf({
      contract: {
        ...BASE_CONTRACT,
        trade_in: tradeIn,
        deposit: { amount: '500.00', paid_on: '2026-09-20' },
        amount_due: '14000.00',
        payment_method: 'Überweisung',
      },
    });

    for (const expected of [
      'Kaufpreis (brutto) 18.500,00 €',
      'Anrechnung Altfahrzeug − 4.000,00 €',
      'Anzahlung vom 20.09.2026 − 500,00 €',
      'Restbetrag 14.000,00 €',
      'Zahlungsart Überweisung',
      'Altfahrzeug',
      'DEMOVIN0000000009',
      'Es ist nicht finanziert oder verpfändet.',
      'Delle an der Tür',
    ]) {
      expect(text).toContain(expected);
    }
  });

  it('prints the bank part of a loan as its own row and what is owed on top', () => {
    const tradeIn = {
      make: 'Demo',
      model: 'Alt 1.2',
      vin: null,
      plate: null,
      mileage: null,
      value: '4000.00',
      loan_open: true,
      loan_bank: 'Demo Bank',
      loan_amount: '4500.00',
      known_accidents: null,
      known_defects: null,
      payoff: { bank_part: '4000.00', owed_extra: '500.00' },
    };
    const text = textOf({
      contract: { ...BASE_CONTRACT, trade_in: tradeIn },
    });

    expect(text).toContain('davon Ablöse an die Bank + 4.000,00 €');
    expect(text).toContain('Differenz von 500,00 € schuldet der Käufer');
  });

  it('prints no trade-in clause without a trade-in', () => {
    const text = textOf();

    expect(text).not.toContain('Altfahrzeug');
    expect(text).toContain('Restbetrag 18.500,00 €');
  });

  it('names an open loan on the trade-in', () => {
    const text = textOf({
      contract: {
        ...BASE_CONTRACT,
        trade_in: {
          ...tradeIn,
          loan_open: true,
          loan_bank: 'Demo Bank',
          loan_amount: '1200.00',
        },
      },
    });

    expect(text).toContain('Offener Kredit bei Demo Bank über 1.200,00 €.');
  });

  it('prints the margin scheme note, and net and tax only on a standard sale', () => {
    // The wording of the invoice, followed by the sentence on the tax.
    const notShown = 'Die Umsatzsteuer wird nicht gesondert ausgewiesen.';
    expect(textOf()).toContain(`${MARGIN_SCHEME_LEGAL_NOTES.AT} ${notShown}`);
    expect(germany()).toContain(`${MARGIN_SCHEME_LEGAL_NOTES.DE} ${notShown}`);

    const standard = textOf({
      contract: {
        ...BASE_CONTRACT,
        vat: { rate: '20', net: '15416.67', tax: '3083.33' },
      },
    });
    expect(standard).toContain('Umsatzsteuer 20 % 3.083,33 €');
    expect(standard).not.toContain('Differenzbesteuerung');
  });

  it('uses German law, HSN / TSN and the two-year limitation for a German seller', () => {
    const text = germany({ warranty: shortened });

    expect(text).toContain('Ansprüche verjähren in zwei Jahren ab Übergabe');
    expect(text).toContain('Verjährungsfrist für Sachmängel');
    expect(text).toContain('Es gilt deutsches Recht');
    expect(text).toContain('1234 / ABC');
    expect(text).not.toContain('Erstzulassung mehr als');
    expect(text).not.toContain('Basisfrist');
    expect(text).toContain('USt-IdNr.: ATU12345678');
    expect(text).toContain('Handelsregisternummer: FN 123456a');
    expect(text).toContain('Registergericht: Handelsgericht Wien');
    expect(text).not.toContain('Firmenbuch');
    expect(text).not.toContain('UID:');
  });

  it('uses Austrian field names and no HSN / TSN for an Austrian seller', () => {
    const text = textOf({
      contract: { ...BASE_CONTRACT, pickerl_valid_until: '2027-05' },
    });

    expect(text).toContain('Pickerl gültig bis 05/2027');
    expect(text).toContain('Es gilt österreichisches Recht');
    expect(text).toContain('UID: ATU12345678');
    expect(text).toContain('Firmenbuchnummer: FN 123456a');
    expect(text).not.toContain('HSN');
    expect(text).not.toContain('1234 / ABC');
  });

  it('writes a foreign buyer country out', () => {
    const text = textOf({
      buyer: { ...BASE_INPUT.buyer, address_country: 'DE' },
    });

    expect(text).toContain('Linz Deutschland');
  });

  it('keeps the statutory warranty for a business until the exclusion is chosen', () => {
    const open = textOf({ buyer: company, warranty: b2b });
    expect(open).toContain('Es gilt die gesetzliche Gewährleistung.');
    expect(open).not.toContain('ausgeschlossen');

    const excluded = textOf({
      buyer: company,
      warranty: b2b,
      contract: { ...BASE_CONTRACT, warranty_excluded: true },
    });
    expect(excluded).toContain('Die Gewährleistung ist ausgeschlossen');
    expect(excluded).not.toContain('Es gilt die gesetzliche Gewährleistung');
    expect(excluded).not.toContain('Basisfrist');
  });

  it('labels the buyer by the warranty regime, so party block and warranty section agree', () => {
    const consumerCompany = textOf({ buyer: company });
    expect(consumerCompany).toContain('Linz Verbraucher');
    expect(consumerCompany).not.toContain('Linz Unternehmer');

    const b2bPrivate = textOf({ warranty: b2b });
    expect(b2bPrivate).toContain('Linz Unternehmer');
    expect(b2bPrivate).not.toContain('Linz Verbraucher');
  });

  it('adds the Garantie clause only when configured, also on an EN contract', () => {
    const garantie = { months: 12, terms: '<script>alert("x")</script>' };

    for (const documentLocale of ['de', 'en'] as const) {
      const text = textOf({ garantie, documentLocale });
      expect(text).toContain('Freiwillige Garantie');
      expect(text).toContain('Garantiegeber Demo Autohaus GmbH');
      expect(text).toContain('12 Monate ab Übergabe');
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
      '84.500 km',
      '18.500,00 €',
      'zwei Jahre ab Übergabe',
      '08.10.2028',
      'Seite 1 von',
    ]) {
      expect(text).toContain(expected);
    }
    expect(text).not.toContain('Freiwillige Garantie'.toUpperCase());
  });

  it('renders a draft with trade-in, deposit, defects and both signature fields', async () => {
    const snapshot = buildKaufvertragSnapshot({
      ...BASE_INPUT,
      warranty: {
        ...BASE_INPUT.warranty,
        regime: 'CONSUMER_SHORTENED',
        basePeriodYears: 1,
        baseEndsOn: new Date('2027-10-08T00:00:00.000Z'),
      },
      contract: {
        ...BASE_CONTRACT,
        plate: 'W-DEMO2',
        trade_in: {
          payoff: null,
          make: 'Demo',
          model: 'Alt 1.2',
          vin: 'DEMOVIN0000000009',
          plate: 'W-DEMO1',
          mileage: 150000,
          value: '4000.00',
          loan_open: false,
          loan_bank: null,
          loan_amount: null,
          known_accidents: null,
          known_defects: null,
        },
        deposit: { amount: '500.00', paid_on: '2026-09-20' },
        amount_due: '14000.00',
        known_defects: 'Kratzer am Heck',
      },
    });

    // A draft refuses any glyph the fonts lack, so this also proves the minus and the box.
    const { text } = await render(snapshot);

    for (const expected of [
      'W-DEMO2',
      'DEMOVIN0000000009',
      '4.000,00 €',
      '14.000,00 €',
      'Kratzer am Heck',
      '(bekannte Mängel)',
      '(Verkürzung auf ein Jahr)',
    ]) {
      expect(text).toContain(expected);
    }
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
