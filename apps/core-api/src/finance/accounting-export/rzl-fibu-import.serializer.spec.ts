import { describe, expect, it } from 'vitest';
import { DEFAULT_RZL_FORMAT_VERSION } from '../accounting-profile/accounting-profile.codes.js';
import type {
  AccountingExportBookingRow,
  AccountingExportProfileSnapshot,
} from './accounting-export.types.js';
import {
  buildRzlAccountingExportFilename,
  formatRzlAmount,
  formatRzlDate,
  resolveRzlSteuercode,
  rzlOpNumber,
  serializeRzlFibuImport,
} from './rzl-fibu-import.serializer.js';

const baseSerializerParams = {
  rzl: {
    firmNumber: 'FN-4711',
    costCenterLength: null,
    steuercodes: { vat20: '20', vat13: '13', vat10: '10' },
  },
};

function profile(
  overrides: Partial<AccountingExportProfileSnapshot> = {},
): AccountingExportProfileSnapshot {
  return {
    version: 3,
    profileCode: 'ACP-RZL-AT-EUR-1',
    formatVersion: DEFAULT_RZL_FORMAT_VERSION,
    chart: 'UGB',
    accountLength: 4,
    advisorNumber: null,
    clientNumber: null,
    fiscalYearStartMonth: 1,
    defaultDebtorAccount: '2000',
    serializerParams: baseSerializerParams,
    isEnabled: true,
    ...overrides,
  };
}

function row(
  overrides: Partial<AccountingExportBookingRow> = {},
): AccountingExportBookingRow {
  return {
    documentId: 'invoice-1',
    documentKind: 'INVOICE',
    documentNumber: 'RE-2026-0001',
    documentDate: '2026-01-10',
    lineId: 'line-1',
    polarity: 'S',
    net: '100.00',
    tax: '20.00',
    taxRate: '20.00',
    gross: '120.00',
    debtorAccount: '2000',
    revenueAccount: '8400',
    buKey: null,
    bookingText: 'Rechnung RE-2026-0001',
    ...overrides,
  };
}

function serialize(
  rows: AccountingExportBookingRow[],
  profileOverrides: Partial<AccountingExportProfileSnapshot> = {},
) {
  return serializeRzlFibuImport({
    profile: profile(profileOverrides),
    dateFrom: '2026-01-01',
    dateTo: '2026-01-31',
    createdAt: new Date('2026-01-15T10:04:04.000Z'),
    rows,
  });
}

describe('rzl-fibu-import serializer', () => {
  it('formats amounts with a decimal comma and two places', () => {
    expect(formatRzlAmount('120.00')).toBe('120,00');
    expect(formatRzlAmount('0.5')).toBe('0,50');
    expect(formatRzlAmount('7')).toBe('7,00');
  });

  it('rejects negative, over-precise and malformed amounts', () => {
    expect(() => formatRzlAmount('-1.00')).toThrow('Invalid RZL amount');
    expect(() => formatRzlAmount('1.234')).toThrow('Invalid RZL amount');
    expect(() => formatRzlAmount('1,00')).toThrow('Invalid RZL amount');
  });

  it('formats dates as TTMMJJJJ and rejects other shapes', () => {
    expect(formatRzlDate('2026-01-10')).toBe('10012026');
    expect(() => formatRzlDate('10.01.2026')).toThrow('Invalid ISO date');
  });

  it.each([
    ['RE-2026-0001', '20260001'],
    ['0042', '42'],
    ['LR-ABC', ''],
    ['A12345678901234567890', '5678901234567890'],
  ])('derives the numeric OP number of %s', (number, expected) => {
    expect(rzlOpNumber(number)).toBe(expected);
  });

  it('resolves Steuercodes only for the standard rates', () => {
    const steuercodes = { vat20: '20', vat13: '13', vat10: '10' };
    expect(resolveRzlSteuercode('20', steuercodes)).toBe('20');
    expect(resolveRzlSteuercode('13.00', steuercodes)).toBe('13');
    expect(() => resolveRzlSteuercode('19.00', steuercodes)).toThrow(
      'No RZL Steuercode is configured for VAT rate 19.00',
    );
    expect(() => resolveRzlSteuercode('0.00', steuercodes)).toThrow(
      'No RZL Steuercode is configured',
    );
  });

  it('writes CRLF-terminated rows of 41 fields, no header row and no BOM', () => {
    const result = serialize([row()]);
    const lines = result.csvText.split('\r\n');

    expect(lines).toHaveLength(3);
    expect(lines[2]).toBe('');
    expect(lines.slice(0, 2).map((line) => line.split(';').length)).toEqual([
      41, 41,
    ]);
    expect(result.csvText.startsWith('2000;8400;20260001;10012026;;EUR;')).toBe(
      true,
    );
    expect(result.byteLength).toBe(result.bytes.length);
  });

  it('writes no quotes and keeps 40 characters per booking text line', () => {
    const text = `Rechnung ${'x'.repeat(50)}`;
    const fields = serialize([row({ bookingText: text })]).csvText.split(';');

    expect(fields[23]).toBe(text.slice(0, 40));
    expect(fields[24]).toBe(text.slice(40));
  });

  it('encodes umlauts as Windows-1252 single bytes', () => {
    const result = serialize([row({ bookingText: 'Rückgabe Ö' })]);

    expect(result.bytes.toString('latin1')).toContain(';Rückgabe Ö;');
  });

  it('is deterministic for identical frozen inputs', () => {
    expect(serialize([row()]).sha256).toBe(serialize([row()]).sha256);
  });

  it.each(['Test 😀', 'Test \uFFFD'])(
    'rejects %s with a character outside Windows-1252 instead of replacing it',
    (bookingText) => {
      expect(() => serialize([row({ bookingText })])).toThrow(
        'cannot be written to a Windows-1252 import file',
      );
    },
  );

  it('rejects separators, quotes and formula-leading text', () => {
    expect(() => serialize([row({ bookingText: 'A;B' })])).toThrow(
      'cannot be written to a Windows-1252 import file',
    );
    expect(() => serialize([row({ bookingText: 'say "hi"' })])).toThrow(
      'cannot be written to a Windows-1252 import file',
    );
    expect(() => serialize([row({ bookingText: '=SUM(A1)' })])).toThrow(
      'cannot be written to a Windows-1252 import file',
    );
    for (const bookingText of ['=1+1', '+cmd', '-1', '@SUM(A1)']) {
      expect(() => serialize([row({ bookingText })])).toThrow(
        'cannot be written to a Windows-1252 import file',
      );
    }
  });

  it('refuses a profile that is not pinned to the Euro-Version layout', () => {
    expect(() =>
      serialize([row()], { formatVersion: 'RZL-FIBU-IMPORT-ACP-DRAFT-1' }),
    ).toThrow('not the pinned layout');
  });

  it('refuses a row whose account is missing', () => {
    expect(() => serialize([row({ debtorAccount: '' })])).toThrow(
      'RZL account must be 1 to 9 digits',
    );
  });

  it('requires polarity to match the document kind', () => {
    expect(() =>
      serialize([row({ documentKind: 'CREDIT_NOTE', polarity: 'S' })]),
    ).toThrow('RZL row polarity S does not match CREDIT_NOTE');
  });

  it('rejects DATEV BU keys on RZL rows', () => {
    expect(() => serialize([row({ buKey: '9' })])).toThrow(
      'must not carry DATEV BU keys',
    );
  });

  it('requires the original invoice number on credit rows', () => {
    expect(() =>
      serialize([
        row({
          documentKind: 'CREDIT_NOTE',
          documentNumber: 'CN-2026-0001',
          polarity: 'H',
          originalInvoiceNumber: undefined,
        }),
      ]),
    ).toThrow('RZL credit rows require the original invoice number');
  });

  it('marks a customer payment as settling the open item (Sondercode 99)', () => {
    const [account, counter] = serialize([
      row({
        documentKind: 'CUSTOMER_PAYMENT',
        polarity: 'H',
        tax: '0.00',
        taxRate: '0.00',
        net: '120.00',
        revenueAccount: '2800',
      }),
    ])
      .csvText.split('\r\n')
      .map((line) => line.split(';'));

    // Belegkreis BA; no USt-Schluessel; Sondercode 99 on both lines.
    expect(account.slice(13, 20)).toEqual([
      'BA',
      'RE-2026-0001',
      '1',
      '',
      '',
      '99',
      '1',
    ]);
    expect([counter[0], counter[6], counter[18]]).toEqual([
      '2800',
      '120,00',
      '99',
    ]);
  });

  it('writes a stock booking without tax or open item (AUT-2596)', () => {
    const [account] = serialize([
      row({
        documentKind: 'STOCK_ADJUSTMENT',
        documentNumber: 'BV-62',
        polarity: 'H',
        gross: '18.50',
        net: '18.50',
        tax: '0.00',
        taxRate: '0.00',
        debtorAccount: '1100',
        revenueAccount: '3200',
        bookingText: 'Bestand OF-1007-MAH Bruch',
      }),
    ])
      .csvText.split('\r\n')
      .map((line) => line.split(';'));

    expect([account[0], account[1], account[2], account[7]]).toEqual([
      '1100',
      '3200',
      '',
      '18,50',
    ]);
    expect([account[13], account[16], account[17]]).toEqual(['BV', '', '']);
  });

  it('keeps the last 15 characters of a long document number', () => {
    const [account] = serialize([
      row({ documentNumber: 'RE-STANDORT-2026-0001' }),
    ]).csvText.split('\r\n');

    expect(account.split(';')[14]).toBe('NDORT-2026-0001');
  });

  it('splits a document with different rates and zeroes the total line keys', () => {
    const lines = serialize([
      row(),
      row({
        lineId: 'line-2',
        net: '100.00',
        tax: '10.00',
        taxRate: '10.00',
        gross: '110.00',
        revenueAccount: '8200',
      }),
    ])
      .csvText.trimEnd()
      .split('\r\n')
      .map((line) => line.split(';'));

    // Gegenkonto, Soll, USt-Schluessel, USt-Code, Buchungsart.
    expect(lines.map((f) => [f[1], f[6], f[16], f[17], f[19]])).toEqual([
      ['0', '230,00', '0', '0', '4'],
      ['2000', '0,00', '20', '2', '3'],
      ['2000', '0,00', '10', '2', '3'],
    ]);
  });

  it('books two receipt days of one down payment invoice as two bookings', () => {
    const lines = serialize([
      row({
        documentDate: '2026-02-10',
        net: '416.67',
        tax: '83.33',
        gross: '500.00',
      }),
      row({
        documentDate: '2026-03-05',
        net: '833.33',
        tax: '166.67',
        gross: '1000.00',
      }),
    ])
      .csvText.trimEnd()
      .split('\r\n')
      .map((line) => line.split(';'));

    // Kontonummer, Beleg-Datum, Soll, Haben, Buchungsart: no split total.
    expect(lines.map((f) => [f[0], f[3], f[6], f[7], f[19]])).toEqual([
      ['2000', '10022026', '500,00', '0,00', '1'],
      ['8400', '10022026', '0,00', '416,67', '1'],
      ['2000', '05032026', '1000,00', '0,00', '1'],
      ['8400', '05032026', '0,00', '833,33', '1'],
    ]);
  });

  it.each(['CHE-123.456.789 MWST', 'ATU1;2345678'])(
    'leaves the UID-Nummer empty when the VAT ID %s does not fit the field',
    (customerVatId) => {
      const [debtor] = serialize([row({ customerVatId })]).csvText.split(
        '\r\n',
      );

      expect(debtor.split(';')).toHaveLength(41);
      expect(debtor.split(';')[25]).toBe('');
    },
  );

  it('builds the legacy-free RZL run filename from server identifiers', () => {
    expect(
      buildRzlAccountingExportFilename({
        legalEntityId: 'entity-1',
        dateFrom: '2026-01-01',
        dateTo: '2026-01-31',
        runId: 'run-1',
      }),
    ).toBe('RZL_entity-1_2026-01-01_2026-01-31_run-1.csv');
  });
});
