import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import type { AccountingExportBookingRow } from './accounting-export.types.js';
import { buildRzlAllocationRules } from './accounting-export-allocation-rules.js';
import { collectBlockersForInvoice } from './accounting-export-candidates.js';
import {
  RZL_GOLDEN_CREATED_AT,
  RZL_GOLDEN_DATE_FROM,
  RZL_GOLDEN_DATE_TO,
  rzlGoldenMixedRows,
  rzlGoldenProfile,
} from './fixtures/rzl-golden-scenarios.fixture.js';
import { RZL_FIBU_EURO_PUBLIC_FIELD_NAMES } from './rzl-format.constants.js';
import {
  buildRzlFibuImportLines,
  serializeRzlFibuImport,
} from './rzl-fibu-import.serializer.js';

const fixture = (name: string) =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url));

const steuercodes = {
  vat20: '20',
  vat13: '13',
  vat10: '10',
  icSupply: '2',
  reverseCharge: '1',
};

/** Handbook examples by their number, one list of booking lines each. */
function handbookExamples(): Map<string, string[][]> {
  const examples = new Map<string, string[][]>();
  let current: string[][] = [];
  const lines = fixture('rzl-fibu-handbook-examples.reference.txt')
    .toString('utf8')
    .trimEnd()
    .split('\n');
  for (const line of lines) {
    const header = /^# (\w+) /.exec(line);
    if (header) {
      current = [];
      examples.set(header[1], current);
    } else if (!line.startsWith('#')) {
      current.push(line.split(';'));
    }
  }
  return examples;
}

/** Optional numbers may be empty or zero (handbook 1.2.1); texts are free. */
function comparable(fields: string[]) {
  return Object.fromEntries(
    RZL_FIBU_EURO_PUBLIC_FIELD_NAMES.map((name, index) => {
      const value = fields[index] ?? '';
      return [name, value === '0' || value === '0,00' ? '' : value];
    }).filter(([name]) => !name.startsWith('Buchungstext')),
  );
}

type RowInput = Pick<
  AccountingExportBookingRow,
  'documentNumber' | 'documentDate' | 'net' | 'tax' | 'gross'
> &
  Partial<AccountingExportBookingRow> & {
    debtorAccount: string;
    revenueAccount: string;
  };

function row(input: RowInput): AccountingExportBookingRow {
  return {
    documentId: `doc-${input.documentNumber}`,
    documentKind: 'INVOICE',
    lineId: `line-${input.revenueAccount}`,
    polarity: 'S',
    taxRate: '20.00',
    buKey: null,
    bookingText: 'Text',
    ...input,
  };
}

const credit = {
  documentKind: 'CREDIT_NOTE',
  polarity: 'H',
  originalInvoiceNumber: '101',
} as const;

const EXAMPLES: [string, AccountingExportBookingRow[]][] = [
  [
    '1',
    [
      row({
        documentNumber: '100',
        documentDate: '2025-01-15',
        net: '10000.00',
        tax: '2000.00',
        gross: '12000.00',
        debtorAccount: '20100',
        revenueAccount: '4120',
      }),
    ],
  ],
  [
    '5',
    [
      row({
        documentNumber: '105',
        documentDate: '2025-01-27',
        net: '100000.00',
        tax: '0.00',
        taxRate: '0.00',
        gross: '100000.00',
        taxCase: 'IC_SUPPLY',
        customerVatId: 'DE123456788',
        debtorAccount: '20500',
        revenueAccount: '4155',
      }),
    ],
  ],
  [
    '6',
    [
      row({
        documentNumber: '105',
        documentDate: '2025-01-27',
        net: '10000.00',
        tax: '0.00',
        taxRate: '0.00',
        gross: '10000.00',
        taxCase: 'REVERSE_CHARGE',
        customerVatId: 'ATU12345675',
        debtorAccount: '20600',
        revenueAccount: '4106',
      }),
    ],
  ],
  [
    '7',
    [
      row({
        ...credit,
        documentNumber: '101',
        documentDate: '2025-01-17',
        net: '1000.00',
        tax: '200.00',
        gross: '1200.00',
        debtorAccount: '20100',
        revenueAccount: '4120',
      }),
    ],
  ],
  [
    '10',
    [
      row({
        documentNumber: '102',
        documentDate: '2025-02-25',
        net: '1000.00',
        tax: '130.00',
        taxRate: '13.00',
        gross: '1130.00',
        debtorAccount: '20101',
        revenueAccount: '4011',
      }),
    ],
  ],
  [
    '14a',
    [
      row({
        documentNumber: '103',
        documentDate: '2025-01-15',
        net: '20000.00',
        tax: '4000.00',
        gross: '24000.00',
        debtorAccount: '20200',
        revenueAccount: '4120',
      }),
      row({
        documentNumber: '103',
        documentDate: '2025-01-15',
        net: '30000.00',
        tax: '6000.00',
        gross: '36000.00',
        debtorAccount: '20200',
        revenueAccount: '4122',
      }),
    ],
  ],
  [
    '23',
    [
      row({
        documentKind: 'PURCHASE_INVOICE',
        polarity: 'H',
        documentNumber: '253',
        documentDate: '2025-05-05',
        net: '1000.00',
        tax: '100.00',
        taxRate: '10.00',
        gross: '1100.00',
        debtorAccount: '30600',
        revenueAccount: '5100',
      }),
    ],
  ],
  [
    '25',
    [
      row({
        documentKind: 'VENDOR_CREDIT_NOTE',
        polarity: 'S',
        documentNumber: '101',
        documentDate: '2025-01-17',
        net: '1000.00',
        tax: '200.00',
        gross: '1200.00',
        debtorAccount: '30100',
        revenueAccount: '5100',
      }),
    ],
  ],
];

/** The handbook lists the counter line first in these two examples. */
const COUNTER_LINE_FIRST = new Set(['7', '23']);

describe('rzl-fibu-import golden files', () => {
  it('pins the official Euro-Version field order (handbook 2.2.1)', () => {
    const reference = fixture('rzl-fibu-euro-public-fields.reference.txt')
      .toString('utf8')
      .trimEnd();

    expect(RZL_FIBU_EURO_PUBLIC_FIELD_NAMES.join(';')).toBe(reference);
    expect(RZL_FIBU_EURO_PUBLIC_FIELD_NAMES).toHaveLength(41);
  });

  it.each(EXAMPLES)('books handbook example %s like RZL does', (id, rows) => {
    const lines = buildRzlFibuImportLines(rows, steuercodes);
    const expected = handbookExamples().get(id)!;
    const ordered = COUNTER_LINE_FIRST.has(id) ? [...lines].reverse() : lines;

    expect(ordered.map(comparable)).toEqual(expected.map(comparable));
  });

  it.each([
    ['synthetic mixed invoice and partial credit', rzlGoldenMixedRows],
  ])('pins the committed bytes: %s', (_label, rows) => {
    const result = serializeRzlFibuImport({
      profile: rzlGoldenProfile,
      dateFrom: RZL_GOLDEN_DATE_FROM,
      dateTo: RZL_GOLDEN_DATE_TO,
      createdAt: RZL_GOLDEN_CREATED_AT,
      rows,
    });

    expect(
      result.bytes.equals(
        fixture('rzl-golden-mixed-invoice-partial-credit.csv'),
      ),
    ).toBe(true);
  });

  describe('documented export blockers (no RZL vendor acceptance claimed)', () => {
    /** A one-line v2 invoice as finalize would freeze it. */
    function invoice(
      [id, number]: string[],
      taxMode: string,
      taxRate: string,
      gross: string,
    ) {
      const allocation = {
        profileCode: 'ACP-RZL-AT-EUR-1',
        profileVersion: 3,
        sourceCategoryKey: 'manual_line',
        sourceCategoryLabel: 'Manual invoice lines',
        revenueAccount: '8400',
        debtorAccount: '2000',
        taxMode,
        taxRate,
        taxTreatment: 'automatic',
        buKey: null,
        countryIso: 'AT',
        currency: 'EUR',
      };
      return {
        id,
        status: 'FINALIZED' as const,
        invoice_number: number,
        site_id: 'site-1',
        legal_entity_id: 'le-1',
        tax_mode: taxMode,
        snapshot: {
          schema_version: 2,
          document_kind: 'INVOICE',
          site_id: 'site-1',
          legal_entity_id: 'le-1',
          currency: 'EUR',
          seller: { name: 'Seller GmbH' },
          items: [
            {
              id: 'line-1',
              net: gross,
              tax: '0.00',
              gross,
              accounting_allocation: allocation,
            },
          ],
          tax_breakdown: [],
          total_net: gross,
          total_tax: '0.00',
          total_gross: gross,
          snapshot_created_at: '2026-01-10T00:00:00.000Z',
          tax_mode: taxMode,
        },
        items: [{ id: 'line-1', accounting_snapshot: allocation }],
      } as Parameters<typeof collectBlockersForInvoice>[0];
    }

    it.each([
      {
        file: 'rzl-margin-scheme-blockers.golden.json',
        document: ['inv-margin-1', 'RE-2026-0003'],
        taxMode: 'MARGIN_SCHEME',
        taxRate: '20.00',
        gross: '120.00',
      },
      {
        file: 'rzl-zero-rate-blockers.golden.json',
        document: ['inv-1', 'RE-2026-0001'],
        taxMode: 'STANDARD',
        taxRate: '0.00',
        gross: '50.00',
      },
    ])('pins the outcome of $file', (scenario) => {
      const { document, taxMode, taxRate, gross } = scenario;
      const blockers = collectBlockersForInvoice(
        invoice(document, taxMode, taxRate, gross),
        buildRzlAllocationRules(steuercodes),
      );

      expect(blockers).toEqual(
        JSON.parse(fixture(scenario.file).toString('utf8')),
      );
    });
  });
});
