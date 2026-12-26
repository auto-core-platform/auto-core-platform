import { beforeAll, describe, expect, it } from '@jest/globals';
import {
  inspectPdf,
  installTypst,
} from '../../pdf-typst/typst-pdf.spec.support.js';
import { TypstRenderer } from '../../pdf-typst/typst-renderer.js';
import { resolveAnkaufvertragFacts } from './ankaufvertrag-facts.js';
import { buildAnkaufvertragDocument } from './ankaufvertrag-pdf.document.js';
import { buildAnkaufvertragSnapshot } from './ankaufvertrag-snapshot.js';
import {
  BRANDING,
  BUSINESS_SELLER,
  contractPurchase,
  TENANT,
} from './ankaufvertrag.spec.support.js';
import { Prisma } from '@prisma/client';

const LOAN = {
  loan_open: true,
  loan_bank: 'Beispielbank',
  loan_amount: new Prisma.Decimal('4200.5'),
  known_accidents: 'Heckschaden 2023, repariert',
};

const BUSINESS = {
  seller_type: 'VENDOR',
  vendor: BUSINESS_SELLER,
  customer: null,
};

const CASES = [
  {
    name: 'AT private seller',
    country: 'AT',
    overrides: {},
    golden: [
      'Ankaufvertrag für ein gebrauchtes Kraftfahrzeug',
      'Vertragsnummer VP-2026-0007',
      'Erika Musterfrau',
      'Privatperson',
      'Demo Autohaus GmbH',
      'Fahrgestellnummer (FIN)',
      'DEMOVIN0000000002',
      'Kennzeichen',
      '04.03.2019',
      '91.200 km',
      '11.250,00 €',
      'Überweisung',
      'erklärt, Eigentümer des Fahrzeugs zu sein',
      'kein Kredit oder Leasing offen',
      'Keine bekannt',
      'Typenschein',
      'Zulassungsschein, Serviceheft',
      'Anzahl Schlüssel',
      'Ort, Datum',
    ],
  },
  {
    name: 'AT business seller with an open loan',
    country: 'AT',
    overrides: { ...BUSINESS, ...LOAN, payment_way: 'CASH' },
    golden: [
      'Gebrauchtwagen Beispiel KG',
      'DE123456789',
      'Unternehmer',
      'verkauft als Unternehmer',
      'ein Kredit offen: Beispielbank, offener Betrag 4.200,50 €',
      'Heckschaden 2023, repariert',
      'Barzahlung',
    ],
  },
  {
    name: 'DE private seller with an open loan',
    country: 'DE',
    overrides: LOAN,
    golden: [
      'Ankaufvertrag über ein gebrauchtes Kraftfahrzeug',
      'Fahrzeug-Identifizierungsnummer (FIN)',
      'Amtliches Kennzeichen',
      'versichert, alleiniger Eigentümer',
      'offene Finanzierung: Beispielbank, Restschuld 4.200,50 €',
      'Zulassungsbescheinigung',
      'Bekannte Sachmängel',
    ],
  },
  {
    name: 'DE business seller',
    country: 'DE',
    overrides: BUSINESS,
    golden: [
      'Gebrauchtwagen Beispiel KG',
      'handelt als Unternehmer',
      'keine offene Finanzierung',
    ],
  },
] as const;

describe('Ankaufvertrag PDF', () => {
  let renderer: TypstRenderer;

  beforeAll(() => {
    installTypst();
    renderer = new TypstRenderer();
  }, 180_000);

  it.each(CASES)(
    'prints the golden text for the $name',
    async ({ country, overrides, golden }) => {
      const { facts } = resolveAnkaufvertragFacts(
        contractPurchase(overrides, country),
      );
      const snapshot = buildAnkaufvertragSnapshot({
        ...facts,
        branding: BRANDING,
      });

      const { pages } = await inspectPdf(
        await renderer.render({
          tenantId: TENANT,
          ...buildAnkaufvertragDocument(TENANT, snapshot, undefined),
        }),
      );
      const text = pages
        .map((page) => page.text)
        .join(' ')
        .replace(/\s+/g, ' ');

      for (const expected of golden) {
        expect(text.toLowerCase()).toContain(expected.toLowerCase());
      }
      // No bank account number of either side, and no lawyer note in the PDF.
      expect(text).not.toMatch(/DE89|AT61|IBAN|Anwalt|juristisch/i);
      expect(JSON.stringify(snapshot)).not.toMatch(/iban|DE89|AT61/i);
    },
  );
});
