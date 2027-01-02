import { describe, expect, it } from 'vitest';
import {
  BANK_EXPORT_COLUMNS,
  bankExportFileName,
  buildBankExportCsv,
  exportedAsManual,
  type BankExportLine,
} from './bank-export-csv.js';

const allocation: BankExportLine = {
  entryType: 'ALLOCATION',
  allocationId: 'pay-1',
  reversesAllocationId: null,
  reversesBatchId: null,
  bankReference: 'REF-1',
  invoiceNumber: 'RE-2026-0001',
  customerName: 'Muster GmbH',
  referenceText: 'Rechnung 0001',
  amount: '161.40',
  currency: 'EUR',
  transferRemainder: '47.40',
  entryAt: new Date('2026-12-14T10:50:31.576Z'),
  bookingDate: '2026-12-13',
};

describe('buildBankExportCsv', () => {
  it('writes header and one line per entry with the batch id', () => {
    const csv = buildBankExportCsv('batch-1', [allocation]);
    const [header, row] = csv
      .replace(String.fromCharCode(0xfeff), '')
      .split('\r\n');
    expect(header).toBe(BANK_EXPORT_COLUMNS.join(';'));
    expect(row).toBe(
      'Zuordnung;RE-2026-0001;Muster GmbH;161,40;EUR;Rechnung 0001;REF-1;47,40;14.12.2026 11:50;13.12.2026;batch-1;pay-1;;',
    );
  });

  it('lets a reversal reference the exported allocation and its batch', () => {
    const csv = buildBankExportCsv('batch-2', [
      {
        ...allocation,
        entryType: 'REVERSAL',
        allocationId: 'pay-1:R',
        reversesAllocationId: 'pay-1',
        reversesBatchId: 'batch-1',
        amount: '-161.40',
      },
    ]);
    expect(csv).toContain(
      'Storno;RE-2026-0001;Muster GmbH;-161,40;EUR;Rechnung 0001;REF-1;47,40;14.12.2026 11:50;13.12.2026;batch-2;pay-1:R;pay-1;batch-1',
    );
  });

  it('still neutralizes text that only starts like a negative number', () => {
    const csv = buildBankExportCsv('b', [
      { ...allocation, referenceText: '-1,00+SUM(A1)' },
    ]);
    expect(csv).toContain(";'-1,00+SUM(A1);");
  });

  it('finds a payment exported as "Manuell", not one exported with a statement line or reversed', () => {
    const csv = buildBankExportCsv('b', [
      allocation,
      { ...allocation, entryType: 'MANUAL', allocationId: 'pay-2' },
      {
        ...allocation,
        entryType: 'REVERSAL',
        allocationId: 'pay-3:R',
        reversesAllocationId: 'pay-3',
        reversesBatchId: 'b0',
      },
    ]);
    expect(exportedAsManual(csv, 'pay-2')).toBe(true);
    expect(exportedAsManual(csv, 'pay-1')).toBe(false);
    expect(exportedAsManual(csv, 'pay-3')).toBe(false);
  });

  it('finds a manual line that a legacy filing line follows', () => {
    const csv = buildBankExportCsv('b', [
      { ...allocation, entryType: 'MANUAL', allocationId: 'pay-2' },
      { ...allocation, entryType: 'LEGACY', allocationId: 'filing-1' },
    ]);

    expect(exportedAsManual(csv, 'pay-2')).toBe(true);
  });

  it('neutralizes formulas and quotes delimiters in free text', () => {
    const csv = buildBankExportCsv('b', [
      { ...allocation, bankReference: '=SUM(A1);x', invoiceNumber: 'a"b' },
    ]);
    expect(csv).toContain(';"a""b";');
    expect(csv).toContain(`;"'=SUM(A1);x";`);
  });

  it('writes German columns only, with no raw enum values', () => {
    expect(BANK_EXPORT_COLUMNS.slice(0, 3)).toEqual([
      'Art',
      'Rechnung',
      'Kunde',
    ]);
    expect(BANK_EXPORT_COLUMNS.slice(-4)).toEqual([
      'Batch-ID',
      'Zuordnungs-ID',
      'Storno zu Zuordnungs-ID',
      'Storno zu Batch-ID',
    ]);
    expect(buildBankExportCsv('b', [allocation])).not.toMatch(
      /ALLOCATION|REVERSAL/,
    );
  });

  it.each([
    ['winter (UTC+1)', '2026-12-14T10:50:31.576Z', '14.12.2026 11:50'],
    ['summer (UTC+2)', '2026-07-01T22:30:00.000Z', '02.07.2026 00:30'],
  ])('writes Vienna time in %s', (_season, instant, expected) => {
    const csv = buildBankExportCsv('b', [
      { ...allocation, entryAt: new Date(instant) },
    ]);
    expect(csv).toContain(`;${expected};`);
  });

  it('is deterministic so a re-download matches byte for byte', () => {
    expect(buildBankExportCsv('b', [allocation])).toBe(
      buildBankExportCsv('b', [allocation]),
    );
  });

  it('names files by company, month (Vienna) and sequence, without a UUID', () => {
    expect(
      bankExportFileName(
        'Autohaus Müller GmbH',
        new Date('2026-12-31T23:30:00.000Z'),
        3,
      ),
    ).toBe('Bankabgleich_Autohaus-Mueller-GmbH_2027-01_0003.csv');
  });
});
