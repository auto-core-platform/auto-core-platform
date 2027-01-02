import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import { buildStockAdjustmentRows } from './accounting-export-booking-rows.js';
import type { AccountingExportBookingRow } from './accounting-export.types.js';
import {
  DATEV_ADMIN_HEADER_FIELD_COUNT,
  DATEV_BUCHUNGSSTAPEL_COLUMN_COUNT,
  DATEV_ENCODING,
} from './datev-format.constants.js';
import { decodeDatevCsv } from './datev-csv.util.js';
import { serializeDatevBuchungsstapel } from './datev-serializer.js';

describe('datev-serializer', () => {
  const profile = {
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

  describe('supplier bill with its own posting date (AUT-4613)', () => {
    function fieldsOf(
      documentDate: string,
      postingDate: string | undefined,
      serializerParams: Record<string, unknown> = {},
    ) {
      const result = serializeDatevBuchungsstapel({
        profile: { ...profile, serializerParams },
        dateFrom: '2027-01-01',
        dateTo: '2027-01-31',
        createdAt: new Date('2027-02-01T10:00:00.000Z'),
        rows: [
          {
            documentId: 'bill-1',
            documentKind: 'PURCHASE_INVOICE',
            documentNumber: 'ER-1',
            documentDate,
            postingDate,
            lineId: 'line-1',
            polarity: 'H',
            net: '100.00',
            tax: '19.00',
            taxRate: '19.00',
            gross: '119.00',
            debtorAccount: '70001',
            revenueAccount: '3400',
            buKey: '9',
            bookingText: 'ER ER-1',
          },
        ],
      });
      const fields = result.csvText.split('\r\n')[2].split(';');
      return {
        belegdatum: fields[9],
        leistungsdatum: fields[114],
        steuerperiode: fields[115],
      };
    }
    const on = { datev: { writeSupplyPeriod: true } };

    it('keeps the bill date as Belegdatum and writes no posting day by default', () => {
      expect(fieldsOf('2027-01-28', '2027-02-01')).toEqual({
        belegdatum: '2801',
        leistungsdatum: '',
        steuerperiode: '',
      });
    });

    it('writes both dates when the profile writes supply and tax period', () => {
      expect(fieldsOf('2027-01-28', '2027-02-01', on)).toEqual({
        belegdatum: '2801',
        leistungsdatum: '28012027',
        steuerperiode: '01022027',
      });
    });

    it('leaves the fields empty for a bill posted in its own month', () => {
      expect(fieldsOf('2027-01-28', undefined, on)).toEqual({
        belegdatum: '2801',
        leistungsdatum: '',
        steuerperiode: '',
      });
    });

    it('writes the posting day as Belegdatum for a bill of the year before, which the file could not tell apart', () => {
      expect(fieldsOf('2026-12-28', '2027-01-02').belegdatum).toBe('0201');
    });
  });

  it('serializes pinned Buchungsstapel format with CRLF, semicolons and decimal comma', () => {
    const createdAt = new Date('2026-01-15T10:04:04.000Z');
    const result = serializeDatevBuchungsstapel({
      profile,
      dateFrom: '2026-01-01',
      dateTo: '2026-01-31',
      createdAt,
      rows: [
        {
          documentId: 'invoice-1',
          documentKind: 'INVOICE',
          documentNumber: 'RE-2026-0001',
          documentDate: '2026-01-10',
          lineId: 'line-1',
          polarity: 'S',
          net: '100.00',
          tax: '19.00',
          taxRate: '19.00',
          gross: '119.00',
          debtorAccount: '1000',
          revenueAccount: '8400',
          buKey: null,
          bookingText: 'RE RE-2026-0001',
        },
        {
          documentId: 'credit-1',
          documentKind: 'CREDIT_NOTE',
          documentNumber: 'CN-2026-0001',
          documentDate: '2026-01-20',
          lineId: 'line-1',
          polarity: 'H',
          net: '100.00',
          tax: '19.00',
          taxRate: '19.00',
          gross: '119.00',
          debtorAccount: '1000',
          revenueAccount: '8400',
          buKey: null,
          bookingText: 'CN CN-2026-0001 / RE RE-2026-0001',
          originalInvoiceNumber: 'RE-2026-0001',
        },
      ],
    });

    expect(result.rowCount).toBe(2);
    expect(result.bytes.toString('hex')).toBeTruthy();
    expect(result.csvText.endsWith('\r\n')).toBe(true);
    expect(result.csvText.replace(/\r\n/g, '').includes('\n')).toBe(false);

    const lines = result.csvText.trimEnd().split('\r\n');
    expect(lines).toHaveLength(4);

    const adminFields = lines[0].split(';');
    expect(adminFields).toHaveLength(DATEV_ADMIN_HEADER_FIELD_COUNT);
    expect(adminFields[0]).toBe('"EXTF"');
    expect(adminFields[4]).toBe('13');

    const columnHeaders = lines[1].split(';');
    expect(columnHeaders).toHaveLength(DATEV_BUCHUNGSSTAPEL_COLUMN_COUNT);
    expect(columnHeaders[0]).toBe('Umsatz (ohne Soll/Haben-Kz)');

    expect(lines[2]).toContain('119,00');
    expect(lines[2]).toContain('"S"');
    expect(lines[2]).toContain('"RE-2026-0001"');
    expect(lines[3]).toContain('"H"');

    const decoded = decodeDatevCsv(result.bytes);
    expect(decoded).toBe(result.csvText);
    expect(DATEV_ENCODING).toBe('win1252');
  });

  it.each([
    [1, '2026-02-01', '2026-02-28', '20260101'],
    [4, '2026-02-01', '2026-02-28', '20250401'],
    [4, '2026-08-01', '2026-08-31', '20260401'],
    [7, '2026-02-01', '2026-02-28', '20250701'],
    [7, '2026-08-01', '2026-08-31', '20260701'],
    [7, '2026-07-01', '2026-07-31', '20260701'],
    [10, '2026-02-01', '2026-02-28', '20251001'],
    [10, '2026-11-01', '2026-11-30', '20261001'],
  ])(
    'AUT-2884: fiscal year start %i with period %s has Wirtschaftsjahr-Beginn %s',
    (fiscalYearStartMonth, dateFrom, dateTo, expected) => {
      const result = serializeDatevBuchungsstapel({
        profile: { ...profile, fiscalYearStartMonth },
        dateFrom,
        dateTo,
        createdAt: new Date('2026-09-15T10:04:04.000Z'),
        rows: [],
      });
      const adminFields = result.csvText.split('\r\n')[0].split(';');
      expect(adminFields[12]).toBe(expected);
    },
  );

  it.each(['=1+1', '+cmd', '-1', '@SUM(A1)'])(
    'refuses booking text %s that starts like a spreadsheet formula (AUT-2277)',
    (bookingText) => {
      expect(() =>
        serializeDatevBuchungsstapel({
          profile,
          dateFrom: '2026-01-01',
          dateTo: '2026-01-31',
          createdAt: new Date('2026-01-15T10:04:04.000Z'),
          rows: [
            {
              documentId: 'invoice-1',
              documentKind: 'INVOICE',
              documentNumber: 'RE-2026-0001',
              documentDate: '2026-01-10',
              lineId: 'line-1',
              polarity: 'S',
              net: '100.00',
              tax: '19.00',
              taxRate: '19.00',
              gross: '119.00',
              debtorAccount: '1000',
              revenueAccount: '8400',
              buKey: null,
              bookingText,
            },
          ],
        }),
      ).toThrow('DATEV field contains unsupported characters');
    },
  );

  describe('fields that follow the DATEV format description (AUT-4864)', () => {
    function headerOf(dateFrom: string, dateTo: string, createdAt: string) {
      return serializeDatevBuchungsstapel({
        profile,
        dateFrom,
        dateTo,
        createdAt: new Date(createdAt),
        rows: [],
      })
        .csvText.split('\r\n')[0]
        .split(';');
    }

    it('writes the creation time with all three digits of the milliseconds', () => {
      const header = headerOf(
        '2026-10-01',
        '2026-10-31',
        '2026-12-05T10:00:00.004Z',
      );
      expect(header[5]).toBe('20261205100000004');
    });

    it.each([
      ['2026-10-01', '2026-10-31', '"ACP 2026-10"'],
      ['2028-02-01', '2028-02-29', '"ACP 2028-02"'],
      ['2026-10-01', '2026-10-15', '"ACP 20261001-20261015"'],
      ['2026-10-02', '2026-10-31', '"ACP 20261002-20261031"'],
      ['2028-02-01', '2028-02-28', '"ACP 20280201-20280228"'],
      ['2026-10-01', '2026-11-30', '"ACP 20261001-20261130"'],
      ['2026-01-01', '2026-12-31', '"ACP 20260101-20261231"'],
    ])('names the batch of %s to %s %s', (dateFrom, dateTo, expected) => {
      const header = headerOf(dateFrom, dateTo, '2027-01-15T10:00:00.000Z');
      expect(header[16]).toBe(expected);
    });

    it('writes every row as not locked and a BU key in quotes, also with the supply period', () => {
      const rows = ['3', '94', null].map((buKey) => ({
        ...stockRow({ buKey }),
        supplyDate: '2026-01-09',
        taxPeriodDate: '2026-01-10',
      }));
      const lines = serializeDatevBuchungsstapel({
        profile: {
          ...profile,
          serializerParams: { datev: { writeSupplyPeriod: true } },
        },
        dateFrom: '2026-01-01',
        dateTo: '2026-01-31',
        createdAt: new Date('2026-02-01T10:00:00.000Z'),
        rows,
      })
        .csvText.trimEnd()
        .split('\r\n')
        .slice(2)
        .map((line) => line.split(';'));

      expect(lines.map((fields) => [fields[8], fields[113]])).toEqual([
        ['"3"', '0'],
        ['"94"', '0'],
        ['', '0'],
      ]);
      expect(lines[0].slice(113, 116)).toEqual(['0', '09012026', '10012026']);
    });
  });

  const stockRow = (
    overrides: Partial<
      Parameters<typeof serializeDatevBuchungsstapel>[0]['rows'][number]
    >,
  ) => ({
    documentId: 'tx-1',
    documentKind: 'STOCK_ADJUSTMENT' as const,
    documentNumber: 'BV-101',
    documentDate: '2026-01-10',
    lineId: 'tx-1',
    polarity: 'S' as const,
    net: '25.00',
    tax: '0.00',
    taxRate: '0.00',
    gross: '25.00',
    debtorAccount: '',
    revenueAccount: '5800',
    buKey: null,
    bookingText: 'BV BRK-001 INVENTORY_COUNT tx-1',
    ...overrides,
  });

  const stockProfile = {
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

  it.each(['documentNumber', 'bookingText', 'buKey'])(
    'refuses the replacement character U+FFFD in %s (AUT-4949)',
    (field) => {
      expect(() =>
        serializeDatevBuchungsstapel({
          profile: stockProfile,
          dateFrom: '2026-01-01',
          dateTo: '2026-01-31',
          createdAt: new Date('2026-01-15T10:04:04.000Z'),
          rows: [stockRow({ [field]: 'M\uFFFDller' })],
        }),
      ).toThrow('DATEV field is not encodable in Windows-1252');
    },
  );

  it('AUT-1049: serializes plus stock correction with mapped account and empty BU-Schlüssel (Scenario 2, Anti-criterion 1)', () => {
    const result = serializeDatevBuchungsstapel({
      profile: stockProfile,
      dateFrom: '2026-01-01',
      dateTo: '2026-01-31',
      createdAt: new Date('2026-01-15T10:04:04.000Z'),
      rows: [stockRow({})],
    });
    const [plusLine] = result.csvText.trimEnd().split('\r\n').slice(2);
    expect(plusLine.split(';').slice(0, 9)).toEqual([
      '25,00',
      '"S"',
      '',
      '',
      '',
      '',
      '',
      '5800',
      '',
    ]);
  });

  it('AUT-1049: serializes minus stock correction with unmapped account and empty BU-Schlüssel (Scenario 5, Anti-criterion 1)', () => {
    const result = serializeDatevBuchungsstapel({
      profile: stockProfile,
      dateFrom: '2026-01-01',
      dateTo: '2026-01-31',
      createdAt: new Date('2026-01-15T10:04:04.000Z'),
      rows: [
        stockRow({
          documentId: 'tx-2',
          documentNumber: 'BV-102',
          polarity: 'H',
          net: '12.50',
          gross: '12.50',
          revenueAccount: '',
        }),
      ],
    });
    const [minusLine] = result.csvText.trimEnd().split('\r\n').slice(2);
    expect(minusLine.split(';').slice(0, 9)).toEqual([
      '12,50',
      '"H"',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
    ]);
  });

  it('AUT-1049: keeps invoice lines including BU-Schlüssel intact when a stock adjustment is in the period (Anti-criterion 3)', () => {
    const invoiceRow: AccountingExportBookingRow = {
      documentId: 'invoice-1',
      documentKind: 'INVOICE',
      documentNumber: 'RE-2026-0001',
      documentDate: '2026-01-10',
      lineId: 'line-1',
      polarity: 'S',
      net: '100.00',
      tax: '19.00',
      taxRate: '19.00',
      gross: '119.00',
      debtorAccount: '1000',
      revenueAccount: '8400',
      buKey: '3',
      bookingText: 'RE RE-2026-0001',
    };
    const createdAt = new Date('2026-01-15T10:04:04.000Z');
    const baseline = serializeDatevBuchungsstapel({
      profile: stockProfile,
      dateFrom: '2026-01-01',
      dateTo: '2026-01-31',
      createdAt,
      rows: [invoiceRow],
    });
    const baselineLines = baseline.csvText.trimEnd().split('\r\n').slice(2);

    const stockRows = buildStockAdjustmentRows(
      {
        id: '33333333-3333-4333-8333-333333333333',
        seq: BigInt(103),
        site_id: 'site-1',
        quantity: new Prisma.Decimal('2.000'),
        cost_basis: new Prisma.Decimal('1.2345'),
        reason: 'INVENTORY_COUNT',
        note: null,
        reversal_of_transaction_id: null,
        reversed_by: [],
        item: { sku: 'BRK-001', name: 'Brake Pad' },
        createdAt: new Date('2026-01-12T10:00:00.000Z'),
      },
      '2026-01-12',
      '5800',
    );
    const combined = serializeDatevBuchungsstapel({
      profile: stockProfile,
      dateFrom: '2026-01-01',
      dateTo: '2026-01-31',
      createdAt,
      rows: [invoiceRow, ...stockRows],
    });
    const combinedLines = combined.csvText.trimEnd().split('\r\n').slice(2);

    expect(combinedLines).toHaveLength(2);
    expect(combinedLines[0]).toBe(baselineLines[0]);
    expect(combinedLines[0].split(';')[8]).toBe('"3"');
    expect(combinedLines[1].split(';')[0]).toBe('2,47');
    expect(combinedLines[1].split(';')[8]).toBe('');
  });
});
