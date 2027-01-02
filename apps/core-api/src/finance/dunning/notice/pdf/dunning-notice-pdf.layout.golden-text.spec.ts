import { describe, expect, it } from 'vitest';
import { DEFAULT_DUNNING_LEVELS } from '../../dunning.constants.js';
import { documentText } from '../../../../invoices/invoice-pdf.spec.support.js';
import { buildDunningNoticeDocument } from './dunning-notice-pdf.document.js';
import { dunningSnapshot } from './dunning-notice-pdf.spec.support.js';

const LANGUAGES = ['de', 'en'] as const;
const LEVELS = [0, 1, 3] as const;
type Language = (typeof LANGUAGES)[number];

const text = (level: number, language: Language) =>
  documentText(
    buildDunningNoticeDocument(dunningSnapshot(level, language), {
      tenantId: 'tenant-a',
    }),
  );

const INVOICE_ROWS =
  'RE-2026-0001 02.03.2026 16.03.2026 € 1.200,00 RE-2026-0002 09.03.2026 23.03.2026 € 80,50';

const COPY = {
  de: {
    head: 'Testwerkstatt GmbH Werkgasse 5 8010 Graz Tel.: +43 316 000000 E-Mail: buero@testwerkstatt.example Firmenbuch/Handelsregister: LG Graz, FN 123456a Mahnnummer: MA-2026-0007 Datum: 04.05.2026 Neue Zahlungsfrist: 11.05.2026 An Erika Muster Ring 1 1010 Wien',
    titles: { 0: 'Zahlungserinnerung', 1: '1. Mahnung', 3: '3. Mahnung' },
    reminder:
      'Nach unseren Unterlagen sind die folgenden Rechnungen noch offen.',
    dunning:
      'Zu den folgenden Rechnungen haben wir nach Fälligkeit noch keinen vollständigen Zahlungseingang festgestellt.',
    table: 'Rechnungsnummer Rechnungsdatum Fällig am Offener Betrag',
    open: 'Offene Rechnungsbeträge: € 1.280,50',
    fee: ' Mahnspesen: € 12,00',
    total: 'Gesamtbetrag:',
    pay: (amount: string) =>
      `Bitte überweisen Sie ${amount} bis spätestens 11.05.2026.`,
    tail: 'Zahlungsdetails Empfänger: Testwerkstatt GmbH Bank: Testbank IBAN: AT611904300234573201 BIC: BKAUATWW Verwendungszweck: RE-2026-0001, RE-2026-0002 Zahlung inzwischen geleistet? Dann bitte ignorieren. Fragen oder Einwände? Bitte wenden Sie sich an Testwerkstatt GmbH, Tel.: +43 316 000000, E-Mail: buero@testwerkstatt.example.',
  },
  en: {
    head: 'Testwerkstatt GmbH Werkgasse 5 8010 Graz Phone: +43 316 000000 Email: buero@testwerkstatt.example Company register: LG Graz, FN 123456a Notice number: MA-2026-0007 Date: 04.05.2026 New payment deadline: 11.05.2026 To Erika Muster Ring 1 1010 Wien',
    titles: {
      0: 'Payment reminder',
      1: 'Dunning notice 1',
      3: 'Dunning notice 3',
    },
    reminder:
      'According to our records, the following invoices are still open.',
    dunning:
      'We have not yet received full payment for the following invoices after their due date.',
    table: 'Invoice number Invoice date Due date Outstanding',
    open: 'Outstanding invoice amounts: € 1.280,50',
    fee: ' Dunning fee: € 12,00',
    total: 'Total:',
    pay: (amount: string) =>
      `Please transfer ${amount} by 11.05.2026 at the latest.`,
    tail: 'Payment details Payee: Testwerkstatt GmbH Bank: Testbank IBAN: AT611904300234573201 BIC: BKAUATWW Payment reference: RE-2026-0001, RE-2026-0002 Already paid in the meantime? Then please disregard this letter. Questions or objections? Please contact Testwerkstatt GmbH, Phone: +43 316 000000, Email: buero@testwerkstatt.example.',
  },
} as const;

function golden(level: 0 | 1 | 3, language: Language): string {
  const copy = COPY[language];
  const amount = level > 0 ? '€ 1.292,50' : '€ 1.280,50';
  return [
    copy.head,
    `${copy.titles[level]} MA-2026-0007`,
    level > 0 ? copy.dunning : copy.reminder,
    copy.table,
    INVOICE_ROWS,
    `${copy.open}${level > 0 ? copy.fee : ''} ${copy.total} ${amount}`,
    copy.pay(amount),
    copy.tail,
  ].join(' ');
}

/** AUT-1073 Vorgabe 5: what every letter must carry. */
const MANDATORY = {
  de: [
    /RE-2026-0001 02\.03\.2026/, // invoice number and date
    /€ 1\.200,00/, // outstanding
    /16\.03\.2026/, // due date
    /IBAN: AT611904300234573201/,
    /Neue Zahlungsfrist: 11\.05\.2026/,
    /Fragen oder Einwände\?.*Testwerkstatt GmbH.*\+43 316 000000.*buero@/,
  ],
  en: [
    /RE-2026-0001 02\.03\.2026/,
    /€ 1\.200,00/,
    /16\.03\.2026/,
    /IBAN: AT611904300234573201/,
    /New payment deadline: 11\.05\.2026/,
    /Questions or objections\?.*Testwerkstatt GmbH.*\+43 316 000000.*buero@/,
  ],
};

const FORBIDDEN = {
  de: [
    /strafanzeige/i,
    /ksv/i,
    /schufa/i,
    /pfändung/i,
    /amtlich|gericht/i,
    /angebot|aktion|rabatt|besuchen sie/i,
  ],
  en: [
    /criminal|police/i,
    /credit (agency|bureau|reference)/i,
    /garnish|seizure|attachment of/i,
    /official notice|court order/i,
    /offer|discount|special|visit us/i,
  ],
};

const CASES = LANGUAGES.flatMap((language) =>
  LEVELS.map((level) => ({ level, language })),
);

describe('dunning letter golden text', () => {
  it('matches the German golden text for levels 0, 1 and 3', () => {
    for (const level of LEVELS) {
      expect(text(level, 'de')).toBe(golden(level, 'de'));
    }
  });

  it('matches the English golden text for levels 0, 1 and 3', () => {
    for (const level of LEVELS) {
      expect(text(level, 'en')).toBe(golden(level, 'en'));
    }
  });

  it('carries every mandatory element at every level in DE and EN', () => {
    for (const { level, language } of CASES) {
      const body = text(level, language);
      for (const element of MANDATORY[language]) {
        expect(body).toMatch(element);
      }
    }
  });

  it('has no forbidden wording in the letter of any default level', () => {
    for (const { level } of DEFAULT_DUNNING_LEVELS) {
      for (const language of LANGUAGES) {
        const body = text(level, language);
        for (const term of FORBIDDEN[language]) {
          expect(body).not.toMatch(term);
        }
      }
    }
  });

  it('shows no interest and no VAT', () => {
    for (const { level, language } of CASES) {
      const body = text(level, language);
      expect(body).not.toMatch(/zinsen|verzugszins|interest/i);
      expect(body).not.toMatch(
        /mwst|\bust\b|ust-id|umsatzsteuer|\bvat\b|\btax\b|20 ?%/i,
      );
    }
  });

  it('shows the fee line above level 0 only', () => {
    for (const language of LANGUAGES) {
      const [label] = COPY[language].fee.trim().split(':');
      expect(text(0, language)).not.toContain(label);
      expect(text(1, language)).toContain(label);
    }
  });

  it('never prints a fee on level 0, even if the snapshot carried one', () => {
    const snapshot = { ...dunningSnapshot(0), fee: '12.00', total: '1292.50' };
    const body = documentText(
      buildDunningNoticeDocument(snapshot, { tenantId: 'tenant-a' }),
    );
    expect(body).not.toContain('Mahnspesen');
    expect(body).toContain('Gesamtbetrag: € 1.280,50');
  });

  it('prints the configured level text instead of the default', () => {
    const snapshot = { ...dunningSnapshot(1), text: 'Eigener Text der Stufe.' };
    const body = documentText(
      buildDunningNoticeDocument(snapshot, { tenantId: 'tenant-a' }),
    );
    expect(body).toContain('Eigener Text der Stufe.');
    expect(body).not.toContain(COPY.de.dunning);
  });
});
