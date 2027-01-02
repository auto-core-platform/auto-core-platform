import { beforeAll, describe, expect, it } from 'vitest';
import { createPdfTranslator } from '../../common/i18n/pdf-i18n.js';
import {
  inspectPdf,
  installTypst,
  logoPng,
} from '../../pdf-typst/typst-pdf.spec.support.js';
import { TypstRenderer } from '../../pdf-typst/typst-renderer.js';
import { createHash } from 'node:crypto';
import type { DisplayLanguage } from '../../common/i18n/display-language.js';
import type { InvoiceSnapshot } from '../../invoices/invoice-snapshot.js';
import {
  formatTreadMm,
  tyreReceiptAcknowledgementText,
  type TyreReceiptData,
  type TyreReceiptTenantTexts,
} from './tyre-receipt.content.js';
import { buildTyreReceiptDocument } from './tyre-receipt.document.js';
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

// Legal texts v1.0 as delivered in AUT-1139 (Memo 17 §8), verbatim.
const DE = {
  nature:
    'Dieser Einlagerungsschein ist eine Übernahmebestätigung und Beweisurkunde über die Einlagerung der unten bezeichneten Reifen bzw. Räder. Er ist nicht der Einlagerungsvertrag selbst und kein Lagerschein oder sonstiges Warenwertpapier (etwa im Sinne des § 475c dHGB). Er verbrieft keine übertragbaren Rechte an den Sachen. Das Eigentum verbleibt beim Kunden.',
  condition:
    'Die angegebenen Profiltiefen und Zustandsangaben dokumentieren den bei der Übernahme äußerlich erkennbaren Zustand. Die Profiltiefe je Rad ist der niedrigste gemessene Wert in den Hauptprofilrillen. Eine Prüfung auf verdeckte Mängel erfolgt nicht. Dieser Schein enthält keine Zusage der Straßenverkehrstauglichkeit. Einwände zum festgehaltenen Zustand können unverzüglich bei der Übergabe erhoben werden.',
  liability:
    'Die Werkstatt verwahrt die Reifen bzw. Räder mit der gesetzlich geschuldeten Sorgfalt. Die Haftung richtet sich nach dem Gesetz. Eine Haftung für Personenschäden sowie für Vorsatz und grobe Fahrlässigkeit wird nicht ausgeschlossen oder beschränkt. Die Einlagerung erfolgt für die vereinbarte Saison bzw. bis zur Abholung. Nicht abgeholte Sätze fordert die Werkstatt schriftlich unter angemessener Fristsetzung zur Abholung auf. Lagergeld kann nach den AGB und der Preisliste anfallen. Eine Verwertung oder Entsorgung erfolgt nur nach vorheriger Ankündigung mit angemessener Frist und nur, soweit Gesetz und AGB dies zulassen. Eine Entsorgung oder Verwertung ohne vorherige Benachrichtigung findet nicht statt.',
  ack: 'Text v1.0 — Ich bestätige die Übernahme der oben bezeichneten Reifen bzw. Räder zur Einlagerung und den dabei festgehaltenen, äußerlich erkennbaren Zustand (einschließlich der angegebenen Profiltiefen). Dieser Schein ist kein Reparaturauftrag, keine Freigabe von Arbeiten und kein Kostenvoranschlag. Es wird kein Preis vereinbart oder bestätigt.',
  gdpr: 'Verantwortliche Stelle für die Verarbeitung der auf diesem Schein enthaltenen personenbezogenen Daten (einschließlich einer etwaigen Unterschrift) ist die ausstellende Werkstatt. Zwecke: Durchführung des Einlagerungsvertrags sowie Nachweis der Übernahme und des Zustands (Art. 6 Abs. 1 lit. b DSGVO; für die Unterschrift als Beweismittel zusätzlich Art. 6 Abs. 1 lit. f DSGVO). Die Plattform ACP wird als Auftragsverarbeiterin eingesetzt. Der Schein und das Unterschriftsbild werden für die Dauer der Einlagerung und anschließend drei Jahre nach Abholung oder sonstiger Beendigung des Vertrags aufbewahrt; länger nur, soweit gesetzliche Aufbewahrungspflichten dies verlangen. Es bestehen die Rechte auf Auskunft, Berichtigung, Löschung, Einschränkung, Widerspruch und Beschwerde bei der Datenschutzbehörde.',
  noPrices: 'Dieser Schein enthält keine Preise und ist keine Rechnung.',
};
const EN = {
  nature:
    'This storage receipt is a confirmation of handover and a record of evidence of the storage of the tyres or wheels listed below. It is not the storage contract itself and not a warehouse warrant or other document of title (such as a Lagerschein under section 475c of the German Commercial Code). It does not confer transferable rights in the goods. Title remains with the customer.',
  condition:
    'The recorded tread depths and condition notes document the visually recognisable condition at handover. The tread depth per wheel is the lowest measured value in the main grooves. There is no inspection for hidden defects. This receipt is not a guarantee of roadworthiness. Objections to the recorded condition may be raised immediately at handover.',
  liability:
    'The workshop stores the tyres or wheels with the care required by law. Liability is governed by law. Liability for personal injury and for intent or gross negligence is not excluded or limited. Storage is for the agreed season or until collection. For sets that are not collected, the workshop will send a written request to collect them, with a reasonable deadline. A storage fee may accrue under the terms and the price list. Sale, use or disposal takes place only after prior notice with a reasonable deadline, and only as permitted by law and the terms. There is no disposal or sale without prior notice.',
  ack: 'Text v1.0 — I confirm handover of the tyres or wheels listed above for storage and the visually recognisable condition recorded at handover (including the stated tread depths). This document is not a repair order, not an approval of work and not a cost estimate. No price is agreed or confirmed.',
  gdpr: 'The controller of the personal data on this receipt (including any signature) is the issuing workshop. Purposes: performance of the storage contract and proof of handover and condition (Article 6(1)(b) GDPR; for the signature as evidence, also Article 6(1)(f) GDPR). The ACP platform is used as a processor. The PDF and the signature image are kept for the duration of storage and then for three years after collection or other end of the contract; longer only where statutory retention duties require it. You have the rights of access, rectification, erasure, restriction, objection, and to lodge a complaint with a data protection authority.',
  noPrices: 'This receipt contains no prices and is not an invoice.',
};

/** Every string of the blocks, whitespace collapsed. */
function blockText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (!value || typeof value !== 'object') return '';
  return Object.values(value)
    .map(blockText)
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ');
}

function documentText(
  value: TyreReceiptData,
  documentLocale: DisplayLanguage = 'de',
  tenantTexts?: TyreReceiptTenantTexts,
): string {
  const { snapshot } = buildTyreReceiptDocument('tenant-a', value, {
    documentLocale,
    tenantTexts,
  });
  return blockText(snapshot.blocks);
}

describe('tyre check-in receipt document blocks', () => {
  it.each([
    ['de', DE, 'Einlagerungsschein', 'Übernahmebestätigung Reifeneinlagerung'],
    ['en', EN, 'Storage receipt', 'Confirmation of tyre handover for storage'],
  ] as const)(
    'carries title, subtitle and legal texts L1–L6 verbatim (%s)',
    (locale, texts, title, subtitle) => {
      const signature = {
        ...data().signature!,
        acknowledgementText: texts.ack,
      };
      const text = documentText(data({ signature }), locale);

      for (const expected of [title, subtitle, ...Object.values(texts)]) {
        expect(text).toContain(expected);
      }
    },
  );

  it.each([
    ['de', 'ALLOY', 'Felgen Alufelge'],
    ['de', 'STEEL', 'Felgen Stahlfelge'],
    ['de', 'NONE', 'Felgen Nur Reifen'],
    ['de', null, 'Felgen nicht angegeben'],
    ['en', null, 'Rims not stated'],
  ] as const)('prints the rim line (%s, %s)', (locale, rimType, line) => {
    const set = { ...data().set, rimType };
    expect(documentText(data({ set }), locale)).toContain(line);
  });

  it.each([
    ['de', 'Anzahl', 2],
    ['de', 'Anzahl', 5],
    ['en', 'Count', 2],
    ['en', 'Count', 5],
  ] as const)(
    'prints the stored number of wheels (%s, %s %s)',
    (locale, label, tyreCount) => {
      const set = { ...data().set, tyreCount };
      const { snapshot } = buildTyreReceiptDocument(
        'tenant-a',
        data({ set }),
        { documentLocale: locale },
      );
      const rows = snapshot.blocks.flatMap((block) =>
        block.type === 'fields' ? block.rows : [],
      );

      expect(rows).toContainEqual({ label, value: String(tyreCount) });
    },
  );

  it('never uses Lagerschein as title and shows no price', () => {
    const { snapshot } = buildTyreReceiptDocument('tenant-a', data(), {
      documentLocale: 'de',
    });

    expect(snapshot.title).not.toContain('Lagerschein');
    expect(documentText(data())).not.toMatch(/€|EUR/);
  });

  it('adds the authoritative German notice to EN documents only', () => {
    const notice = createPdfTranslator('en')('legal.authoritativeGermanNotice');

    expect(documentText(data(), 'en')).toContain(notice);
    expect(documentText(data(), 'de')).not.toContain(
      createPdfTranslator('de')('legal.authoritativeGermanNotice'),
    );
  });

  it('drops bracketed tenant sentences and placeholders when nothing is configured', () => {
    const text = documentText(data({ customerName: 'Pilot Customer' }));

    expect(text).not.toMatch(/[[\]{}]/);
    expect(text).not.toContain('Im Übrigen gelten die AGB');
    expect(text).not.toContain('Weitere Informationen');
    expect(text).not.toContain('und den AGB der Werkstatt');
    expect(text).toContain('Die Haftung richtet sich nach dem Gesetz.');
    expect(text).toContain(
      'Eine Entsorgung oder Verwertung ohne vorherige Benachrichtigung findet nicht statt.',
    );
  });

  it('renders configured tenant parts', () => {
    const text = documentText(data(), 'de', {
      termsApply: true,
      termsUrl: 'https://agb.example.test',
      privacyUrl: 'https://privacy.example.test',
    });

    expect(text).toContain(
      'Die Haftung richtet sich nach dem Gesetz und den AGB der Werkstatt.',
    );
    expect(text).toContain('Weitere Informationen: https://agb.example.test.');
    expect(text).toContain(
      'Weitere Informationen: https://privacy.example.test.',
    );
  });

  it('shows name, time and acknowledgement only when signed', () => {
    expect(documentText(data({ signature: null }))).not.toContain('Text v1.0');

    const signed = documentText(data());
    expect(signed).toContain('Zoë Müller');
    expect(signed).toContain('10:40');
    expect(signed).toContain(DE.ack);
  });

  it.each([
    [1.55, 'de', '1,55'],
    [3.95, 'de', '3,95'],
    [1.55, 'en', '1.55'],
    [4, 'de', '4,0'],
  ] as const)(
    'prints %s mm without rounding up (%s)',
    (value, locale, shown) => {
      expect(formatTreadMm(value, locale)).toBe(shown);
    },
  );
});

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
