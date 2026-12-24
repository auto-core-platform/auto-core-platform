import { createPdfTranslator } from '../../common/i18n/pdf-i18n.js';
import {
  inspectPdf,
  installTypst,
  logoPng,
} from '../../pdf-typst/typst-pdf.spec.support.js';
import { TypstRenderer } from '../../pdf-typst/typst-renderer.js';
import { createHash } from 'node:crypto';
import type { InvoiceSnapshot } from '../../invoices/invoice-snapshot.js';
import {
  tyreReceiptAcknowledgementText,
  type TyreReceiptData,
} from './tyre-receipt.html.js';
import { TyreReceiptRenderer } from './tyre-receipt.renderer.js';

const data = (overrides: Partial<TyreReceiptData> = {}): TyreReceiptData => ({
  receiptNo: 'ES-ABCD1234',
  occurredAt: new Date('2026-10-10T08:30:00.000Z'),
  customerName: 'Zoë Müller <b>',
  vehicle: {
    plate: 'W-DEMO-1',
    makeModel: 'Demo Roadster',
    vin: 'DEMOVIN00000000001',
  },
  set: {
    label: 'Winterräder',
    season: 'WINTER',
    rimType: 'ALLOY',
    tyreCount: 4,
  },
  wheels: [
    {
      position: 'FL',
      tyre: 'Demo Grip',
      size: '205/55 R16 91H',
      dot: '2325',
      lowestTreadMm: 3.25,
    },
  ],
  conditionNotes: 'Kratzer links',
  storage: 'Lager 1 · A-3',
  odometerKm: 84210,
  employeeName: 'Ada Lovelace',
  signature: {
    signerName: 'Zoë Müller',
    signedAt: new Date('2026-10-10T08:40:00.000Z'),
    acknowledgementText: tyreReceiptAcknowledgementText('de'),
    pngDataUrl: `data:image/png;base64,${logoPng.toString('base64')}`,
  },
  ...overrides,
});

const branding = {
  logo: { sha256: createHash('sha256').update(logoPng).digest('hex') },
  tokens: {
    primary_color: '#1E3A5F',
    secondary_color: '#E5E7EB',
    header_band: 'primary',
    footer_band: 'secondary',
    header_text: 'Demo Werkstatt GmbH',
    footer_text: 'Demo Werkstatt · Wien',
  },
} as NonNullable<InvoiceSnapshot['branding']>;

describe('tyre check-in receipt (Typst)', () => {
  const renderer = new TyreReceiptRenderer(new TypstRenderer());

  beforeAll(() => {
    installTypst();
  }, 180_000);

  const textOf = async (
    value: TyreReceiptData,
    options: Parameters<TyreReceiptRenderer['render']>[2],
  ) => {
    const { pages } = await inspectPdf(
      await renderer.render('tenant-a', value, options),
    );
    return { pages, text: pages.map((page) => page.text).join(' ') };
  };

  it.each(['de', 'en'] as const)(
    'prints every fact, the signature and all legal texts in %s',
    async (locale) => {
      const t = createPdfTranslator(locale);
      const { pages, text } = await textOf(data(), {
        documentLocale: locale,
        branding,
        logoPng,
      });

      for (const key of [
        'title',
        'subtitle',
        'signatureSection',
        'legalSection',
        'l6NoPrices',
      ]) {
        expect(text.toLowerCase()).toContain(
          t(`tyreReceipt.${key}`).toLowerCase(),
        );
      }
      for (const expected of [
        'ES-ABCD1234',
        'Zoë Müller <b>',
        'DEMOVIN00000000001',
        '205/55 R16 91H',
        '2325',
        '84210 km',
        'Lager 1 · A-3',
        'Demo Werkstatt · Wien',
      ]) {
        expect(text).toContain(expected);
      }
      // Stored precision, never rounded up.
      expect(text).toContain(locale === 'de' ? '3,25 mm' : '3.25 mm');
      expect(
        text.includes(t('legal.authoritativeGermanNotice').slice(0, 30)),
      ).toBe(locale === 'en');
      // Logo and signature.
      expect(pages.reduce((sum, page) => sum + page.images, 0)).toBe(2);
    },
  );

  it('omits absent parts on an unbranded, unsigned receipt', async () => {
    const { pages, text } = await textOf(
      data({ signature: null, vehicle: null, wheels: [], storage: null }),
      { documentLocale: 'de' },
    );

    expect(text).not.toContain('DEMOVIN');
    expect(text).not.toContain('2325');
    expect(text).not.toContain('Zoë Müller 10.10.');
    expect(pages[0]?.images).toBe(0);
  });

  it('breaks a very long condition note over pages without losing the legal texts', async () => {
    const { pages, text } = await textOf(
      data({
        conditionNotes: 'Sehr lange Notiz zum Reifenzustand. '.repeat(300),
      }),
      { documentLocale: 'de' },
    );

    expect(pages.length).toBeGreaterThan(1);
    expect(text).toContain(`Seite ${pages.length} von ${pages.length}`);
    expect(text).toContain(createPdfTranslator('de')('tyreReceipt.l6NoPrices'));
  });

  it('prints a check-in note that no font covers with a substitute', async () => {
    const { text } = await textOf(data({ conditionNotes: 'Profil ≥ 3 mm' }), {
      documentLocale: 'de',
    });

    expect(text).toContain('Profil \uFFFD 3 mm');
  });

  it('fails closed when the frozen logo bytes are missing', async () => {
    await expect(
      renderer.render('tenant-a', data(), { documentLocale: 'de', branding }),
    ).rejects.toMatchObject({
      response: { code: 'BRAND_RENDER_INPUT_UNAVAILABLE' },
    });
  });
});
