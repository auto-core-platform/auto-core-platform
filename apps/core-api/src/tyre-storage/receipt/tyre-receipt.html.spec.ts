import { escapeHtml } from '../../common/pdf/pdf-layout.js';
import {
  buildTyreReceiptHtmlDocument,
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
  it('renders title, subtitle and the DE legal texts L1, L2, L3, L5, L6 verbatim', () => {
    const html = buildTyreReceiptHtmlDocument(receipt(), 'de', escapeHtml);
    const plain = text(html);
    expect(html).toContain('<h1>Einlagerungsschein</h1>');
    expect(plain).toContain('Übernahmebestätigung Reifeneinlagerung');
    expect(plain).toContain(DE.nature);
    expect(plain).toContain(DE.condition);
    expect(plain).toContain(DE.liability);
    expect(plain).toContain(DE.gdpr);
    expect(plain).toContain(DE.noPrices);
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

  it('prints the lowest tread per wheel with one decimal', () => {
    const plain = text(
      buildTyreReceiptHtmlDocument(receipt(), 'de', escapeHtml),
    );
    expect(plain).toContain('3.5 mm');
  });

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
