import { describe, expect, it } from 'vitest';
import { computeSignedTotals } from './accounting-export-candidates.js';
import type { AccountingExportBookingRow } from './accounting-export.types.js';
import { DATEV_DATA_COLUMN_INDEX } from './datev-format.constants.js';
import { serializeDatevBuchungsstapel } from './datev-serializer.js';

const baseProfile = {
  version: 2,
  profileCode: 'ACP-DATEV-DE-EUR-1',
  formatVersion: 'EXTF-700-Buchungsstapel-13',
  chart: 'SKR03',
  accountLength: 4,
  advisorNumber: '12345',
  clientNumber: '1',
  fiscalYearStartMonth: 1,
  defaultDebtorAccount: '1000',
  serializerParams: {},
  isEnabled: true,
};

const createdAt = new Date('2026-01-15T10:04:04.000Z');

function bookingRow(
  overrides: Partial<AccountingExportBookingRow> & {
    taxRate: string;
    net: string;
    tax: string;
    gross: string;
  },
): AccountingExportBookingRow {
  return {
    documentId: 'invoice-1',
    documentKind: 'INVOICE',
    documentNumber: 'RE-2026-0001',
    documentDate: '2026-01-10',
    lineId: 'line-1',
    polarity: 'S',
    debtorAccount: '1000',
    revenueAccount: '8400',
    buKey: null,
    bookingText: 'RE RE-2026-0001',
    ...overrides,
  };
}

/**
 * Expressions of the header fields ACP fills, by DATEV field number, copied from the page "Header" of
 * developer.datev.de (read on 2026-12-31). One reading of ours: the page writes field 17 as `[\w.-/ ]`, which taken
 * literally is a range without the hyphen; it is read here as the characters `.`, `-` and `/`.
 */
const HEADER_EXPRESSIONS: ReadonlyArray<[number, RegExp]> = [
  [1, /^["](EXTF|DTVF)["]$/],
  [2, /^(700)$/],
  [3, /^(16|20|21|46|48|65)$/],
  [
    4,
    /^["](Buchungsstapel|Wiederkehrende Buchungen|Debitoren\/Kreditoren|Kontenbeschriftungen|Zahlungsbedingungen|Diverse Adressen)["]$/,
  ],
  [5, /^(2|4|5|13)$/],
  [
    6,
    /^([2])([0])([0-9]{2})(0[1-9]|1[0-2])(0[1-9]|[1-2][0-9]|3[0-1])(2[0-3]|[01][0-9])([0-5][0-9])([0-5][0-9][0-9][0-9][0-9])$/,
  ],
  [8, /^["]\w{0,2}["]$/],
  [11, /^(\d{4,6}|\d{7})$/],
  [12, /^\d{1,5}$/],
  [13, /^([2])([0])([0-9]{2})(0[1-9]|1[0-2])(0[1-9]|[1-2][0-9]|3[0-1])$/],
  [14, /^[4-8]$/],
  [15, /^([2])([0])([0-9]{2})(0[1-9]|1[0-2])(0[1-9]|[1-2][0-9]|3[0-1])$/],
  [16, /^([2])([0])([0-9]{2})(0[1-9]|1[0-2])(0[1-9]|[1-2][0-9]|3[0-1])$/],
  [17, /^["][\w.\-/ ]{0,30}["]$/],
  [19, /^[1-2]$/],
  [21, /^(0|1)$/],
  [22, /^["]([A-Z]{3})["]$/],
];

/** Checks the header line against DATEV's expressions and returns its fields. */
function expectDatevHeader(csvText: string): string[] {
  const fields = csvText.split('\r\n')[0].split(';');
  for (const [number, expression] of HEADER_EXPRESSIONS) {
    expect(fields[number - 1]).toMatch(expression);
  }
  return fields;
}

/** A renewed hash alone would also pin a wrong format, so every golden file is checked field by field too. */
function expectDatevFormat(csvText: string): void {
  const fields = expectDatevHeader(csvText);
  const rows = csvText.trimEnd().split('\r\n').slice(2);
  expect([fields[5], fields[7], fields[16], fields[20]]).toEqual([
    '20260115100404000',
    '"AC"',
    '"ACP 2026-01"',
    '0',
  ]);
  expect(
    rows.map((row) => row.split(';')[DATEV_DATA_COLUMN_INDEX.FESTSCHREIBUNG]),
  ).toEqual(['0', '0']);
}

describe('datev-serializer golden bytes', () => {
  it('keeps the header within the DATEV expressions for the longest profile numbers', () => {
    const { csvText } = serializeDatevBuchungsstapel({
      profile: {
        ...baseProfile,
        accountLength: 8,
        advisorNumber: '9999999',
        clientNumber: '99999',
        fiscalYearStartMonth: 10,
      },
      dateFrom: '2026-01-01',
      dateTo: '2026-01-31',
      createdAt,
      rows: [],
    });

    expect(expectDatevHeader(csvText).slice(10, 14)).toEqual([
      '9999999',
      '99999',
      '20251001',
      '8',
    ]);
  });

  it('keeps the header within the DATEV expressions for a part of a month and milliseconds 004', () => {
    const { csvText } = serializeDatevBuchungsstapel({
      profile: baseProfile,
      dateFrom: '2026-10-01',
      dateTo: '2026-10-15',
      createdAt: new Date('2026-12-31T23:59:59.004Z'),
      rows: [],
    });

    const fields = expectDatevHeader(csvText);
    expect([fields[5], fields[16]]).toEqual([
      '20261231235959004',
      '"ACP 20261001-20261015"',
    ]);
  });

  it('pins the legacy 19% invoice + credit fixture bytes', () => {
    const result = serializeDatevBuchungsstapel({
      profile: baseProfile,
      dateFrom: '2026-01-01',
      dateTo: '2026-01-31',
      createdAt,
      rows: [
        bookingRow({
          taxRate: '19.00',
          net: '100.00',
          tax: '19.00',
          gross: '119.00',
        }),
        bookingRow({
          documentId: 'credit-1',
          documentKind: 'CREDIT_NOTE',
          documentNumber: 'CN-2026-0001',
          documentDate: '2026-01-20',
          polarity: 'H',
          taxRate: '19.00',
          net: '100.00',
          tax: '19.00',
          gross: '119.00',
          bookingText: 'CN CN-2026-0001 / RE RE-2026-0001',
          originalInvoiceNumber: 'RE-2026-0001',
        }),
      ],
    });

    expectDatevFormat(result.csvText);
    expect(result.sha256).toBe(
      '53f48170aaa9c1e1115ceceabb5560e3beaea837b834beb95f46f83965bf471e',
    );
  });

  it.each([
    {
      taxRate: '20.00',
      net: '100.00',
      tax: '20.00',
      gross: '120.00',
      expectedSha256:
        '32d3f424d9b2b6cf725a1d8fd02908ef59cab57bfceee419b559ada423617260',
    },
    {
      taxRate: '13.00',
      net: '100.00',
      tax: '13.00',
      gross: '113.00',
      expectedSha256:
        'c55f8d6e38997df7da5f806637914ab293d974385cb7a84f086ff0cb35ee128a',
    },
    {
      taxRate: '10.00',
      net: '100.00',
      tax: '10.00',
      gross: '110.00',
      expectedSha256:
        '8b114b8485967ce977789cdbc74cd6df0da6d4011eaf7dd1f5573d6537b40905',
    },
  ])(
    'pins golden bytes for Austrian VAT $taxRate invoices and mirrored credit notes',
    ({ taxRate, net, tax, gross, expectedSha256 }) => {
      const rows: AccountingExportBookingRow[] = [
        bookingRow({ taxRate, net, tax, gross }),
        bookingRow({
          documentId: 'credit-1',
          documentKind: 'CREDIT_NOTE',
          documentNumber: 'CN-2026-0002',
          documentDate: '2026-01-21',
          polarity: 'H',
          taxRate,
          net,
          tax,
          gross,
          bookingText: 'CN CN-2026-0002 / RE RE-2026-0001',
          originalInvoiceNumber: 'RE-2026-0001',
        }),
      ];

      const result = serializeDatevBuchungsstapel({
        profile: baseProfile,
        dateFrom: '2026-01-01',
        dateTo: '2026-01-31',
        createdAt,
        rows,
      });

      expect(result.rowCount).toBe(2);
      expectDatevFormat(result.csvText);
      expect(result.sha256).toBe(expectedSha256);
      expect(result.csvText).toContain(gross.replace('.', ','));
      expect(result.csvText).toContain('"S"');
      expect(result.csvText).toContain('"H"');

      const totals = computeSignedTotals(rows);
      expect(totals).toHaveLength(1);
      expect(totals[0]?.taxRate).toBe(taxRate);
      expect(totals[0]?.net).toBe('0.00');
      expect(totals[0]?.tax).toBe('0.00');
      expect(totals[0]?.gross).toBe('0.00');
    },
  );
});
