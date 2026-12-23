import { escapeHtml } from '../../common/pdf/pdf-layout.js';
import {
  buildTyreReceiptHtmlDocument,
  formatTreadMm,
  type TyreReceiptData,
} from './tyre-receipt.html.js';
import { lowestTreadMm } from './tyre-receipt.min-tread.js';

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

const SIGNATURE_PNG = 'data:image/png;base64,iVBORw0KGgo=';

function receipt(overrides: Partial<TyreReceiptData> = {}): TyreReceiptData {
  return {
    receiptNo: 'ES-1A2B3C4D',
    occurredAt: new Date('2026-11-30T09:15:00Z'),
    customerName: 'Pilot Customer',
    vehicle: {
      plate: 'W-TEST-1',
      makeModel: 'VW Golf',
      vin: 'WVWZZZ1KZAW000001',
    },
    set: {
      label: 'Winter 2026',
      season: 'WINTER',
      rimType: 'ALLOY',
      tyreCount: 4,
    },
    wheels: [
      {
        position: 'FL',
        tyre: 'Michelin Alpin 6',
        size: '205/55 R16',
        dot: '2321',
        lowestTreadMm: 3.5,
      },
    ],
    conditionNotes: 'Kratzer an Felge',
    storage: 'TYRE-RACK · A-3',
    odometerKm: 45210,
    employeeName: 'Max Mechaniker',
    signature: null,
    ...overrides,
  };
}

/** Text content of the rendered HTML, whitespace collapsed. */
function text(html: string): string {
  const body = html.slice(html.indexOf('<body>'));
  return body
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ');
}

describe('buildTyreReceiptHtmlDocument', () => {
  it.each([
    ['de', DE, 'Einlagerungsschein', 'Übernahmebestätigung Reifeneinlagerung'],
    ['en', EN, 'Storage receipt', 'Confirmation of tyre handover for storage'],
  ] as const)(
    'renders title, subtitle and legal texts L1–L6 verbatim (%s)',
    (locale, texts, title, subtitle) => {
      const html = buildTyreReceiptHtmlDocument(
        receipt({
          signature: {
            signerName: 'Erika Muster',
            signedAt: new Date('2026-11-30T09:20:00Z'),
            acknowledgementText: texts.ack,
            pngDataUrl: SIGNATURE_PNG,
          },
        }),
        locale,
        escapeHtml,
      );
      const plain = text(html);
      expect(html).toContain(`<h1>${title}</h1>`);
      expect(plain).toContain(subtitle);
      expect(plain).toContain(texts.nature);
      expect(plain).toContain(texts.condition);
      expect(plain).toContain(texts.liability);
      expect(plain).toContain(texts.ack);
      expect(plain).toContain(texts.gdpr);
      expect(plain).toContain(texts.noPrices);
    },
  );

  it.each([
    ['de', 'ALLOY', 'Felgen Alufelge'],
    ['de', 'STEEL', 'Felgen Stahlfelge'],
    ['de', 'NONE', 'Felgen Nur Reifen'],
    ['de', null, 'Felgen nicht angegeben'],
    ['en', null, 'Rims not stated'],
  ] as const)('prints the rim line (%s, %s)', (locale, rimType, line) => {
    const set = { ...receipt().set, rimType };
    const html = buildTyreReceiptHtmlDocument(receipt({ set }), locale, escapeHtml);
    expect(text(html)).toContain(line);
  });

  it('never uses Lagerschein as title and shows no price', () => {
    const html = buildTyreReceiptHtmlDocument(receipt(), 'de', escapeHtml);
    expect(html).not.toMatch(/<h1>[^<]*Lagerschein/);
    expect(text(html)).not.toMatch(/€|EUR/);
  });

  it('renders EN texts and appends the authoritative German notice', () => {
    const html = buildTyreReceiptHtmlDocument(receipt(), 'en', escapeHtml);
    const plain = text(html);
    expect(html).toContain('<h1>Storage receipt</h1>');
    expect(plain).toContain('Confirmation of tyre handover for storage');
    expect(plain).toContain(EN.nature);
    expect(plain).toContain(EN.noPrices);
    expect(plain).toContain(
      'The German version of the legal texts is authoritative.',
    );
  });

  it('does not append the German notice to DE documents', () => {
    const html = buildTyreReceiptHtmlDocument(receipt(), 'de', escapeHtml);
    expect(html).not.toContain('legal-notice');
  });

  it('drops bracketed tenant sentences and placeholders when nothing is configured', () => {
    const plain = text(
      buildTyreReceiptHtmlDocument(receipt(), 'de', escapeHtml),
    );
    expect(plain).not.toMatch(/[[\]{}]/);
    expect(plain).not.toContain('Im Übrigen gelten die AGB');
    expect(plain).not.toContain('Weitere Informationen');
    expect(plain).not.toContain('und den AGB der Werkstatt');
    expect(plain).toContain('Die Haftung richtet sich nach dem Gesetz.');
    expect(plain).toContain(
      'Eine Entsorgung oder Verwertung ohne vorherige Benachrichtigung findet nicht statt.',
    );
  });

  it('renders configured tenant parts', () => {
    const plain = text(
      buildTyreReceiptHtmlDocument(receipt(), 'de', escapeHtml, {
        termsApply: true,
        termsUrl: 'https://agb.example.test',
        privacyUrl: 'https://privacy.example.test',
      }),
    );
    expect(plain).toContain(
      'Die Haftung richtet sich nach dem Gesetz und den AGB der Werkstatt.',
    );
    expect(plain).toContain('Weitere Informationen: https://agb.example.test.');
    expect(plain).toContain(
      'Weitere Informationen: https://privacy.example.test.',
    );
  });

  it('shows the signature block with name, time and acknowledgement only when signed', () => {
    const unsigned = text(
      buildTyreReceiptHtmlDocument(receipt(), 'de', escapeHtml),
    );
    expect(unsigned).not.toContain('Text v1.0');

    const signed = buildTyreReceiptHtmlDocument(
      receipt({
        signature: {
          signerName: 'Erika Muster',
          signedAt: new Date('2026-11-30T09:20:00Z'),
          acknowledgementText: DE.ack,
          pngDataUrl: SIGNATURE_PNG,
        },
      }),
      'de',
      escapeHtml,
    );
    const plain = text(signed);
    expect(plain).toContain('Erika Muster');
    expect(plain).toContain('10:20');
    expect(plain).toContain(DE.ack);
    expect(signed).toContain(`src="${SIGNATURE_PNG}"`);
  });

  it('prints the lowest tread per wheel in the document locale', () => {
    const plain = text(
      buildTyreReceiptHtmlDocument(receipt(), 'de', escapeHtml),
    );
    expect(plain).toContain('3,5 mm');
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

  it('escapes user content', () => {
    const html = buildTyreReceiptHtmlDocument(
      receipt({ conditionNotes: '<script>alert(1)</script>' }),
      'de',
      escapeHtml,
    );
    expect(html).not.toContain('<script>alert(1)</script>');
  });
});

describe('lowestTreadMm', () => {
  const d = (value: string) => ({ toString: () => value });

  it('uses the minimum of the measured points, never the mean', () => {
    expect(
      lowestTreadMm({
        tread_inner_mm: d('4.50'),
        tread_middle_mm: d('3.00'),
        tread_outer_mm: d('2.20'),
      }),
    ).toBe(2.2);
  });

  it('falls back to the single middle value', () => {
    expect(
      lowestTreadMm({
        tread_inner_mm: null,
        tread_middle_mm: d('3.50'),
        tread_outer_mm: null,
      }),
    ).toBe(3.5);
  });
});
