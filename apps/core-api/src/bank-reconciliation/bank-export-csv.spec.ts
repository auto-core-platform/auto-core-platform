import {
  BANK_EXPORT_COLUMNS,
  bankExportFileName,
  buildBankExportCsv,
  type BankExportLine,
} from './bank-export-csv.js';

const allocation: BankExportLine = {
  entryType: 'ALLOCATION',
  allocationId: 'pay-1',
  reversesAllocationId: null,
  reversesBatchId: null,
  bankReference: 'REF-1',
  invoiceNumber: 'RE-2026-0001',
  amount: '204.00',
  currency: 'EUR',
  transferRemainder: '47.40',
  entryAt: new Date('2026-12-01T10:00:00.000Z'),
};

describe('buildBankExportCsv', () => {
  it('writes header and one line per entry with the batch id', () => {
    const csv = buildBankExportCsv('batch-1', [allocation]);
    const [header, row] = csv
      .replace(String.fromCharCode(0xfeff), '')
      .split('\r\n');
    expect(header).toBe(BANK_EXPORT_COLUMNS.join(';'));
    expect(row).toBe(
      'batch-1;ALLOCATION;pay-1;;;REF-1;RE-2026-0001;204.00;EUR;47.40;2026-12-01T10:00:00.000Z',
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
      },
    ]);
    expect(csv).toContain(
      'batch-2;REVERSAL;pay-1:R;pay-1;batch-1;REF-1;RE-2026-0001;204.00',
    );
  });

  it('neutralizes formulas and quotes delimiters in free text', () => {
    const csv = buildBankExportCsv('b', [
      { ...allocation, bankReference: '=SUM(A1);x', invoiceNumber: 'a"b' },
    ]);
    expect(csv).toContain(`"'=SUM(A1);x";"a""b"`);
  });

  it('is deterministic so a re-download matches byte for byte', () => {
    expect(buildBankExportCsv('b', [allocation])).toBe(
      buildBankExportCsv('b', [allocation]),
    );
  });

  it('names files per legal entity and sequence', () => {
    expect(bankExportFileName('12345678-aaaa', 3)).toBe(
      'bankabgleich_12345678_0003.csv',
    );
  });
});
