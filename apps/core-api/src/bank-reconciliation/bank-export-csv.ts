/** ADR-0040 incremental reconciliation CSV: one line per new allocation or reversal. */
export type BankExportLine = {
  entryType: 'ALLOCATION' | 'REVERSAL';
  allocationId: string;
  /** Reversals only: the originally exported allocation and the batch that carried it. */
  reversesAllocationId: string | null;
  reversesBatchId: string | null;
  bankReference: string;
  invoiceNumber: string;
  amount: string;
  currency: string;
  /** Unallocated remainder of the related transfer when the batch was created. */
  transferRemainder: string;
  entryAt: Date;
};

export const BANK_EXPORT_COLUMNS = [
  'BatchId',
  'EntryType',
  'AllocationId',
  'ReversesAllocationId',
  'ReversesBatchId',
  'BankReference',
  'InvoiceNumber',
  'Amount',
  'Currency',
  'TransferRemainder',
  'EntryAt',
] as const;

const BOM = String.fromCharCode(0xfeff);
const FORMULA_START = /^[=+\-@\t\r]/;

function cell(value: string): string {
  // Neutralize spreadsheet formulas, then quote anything that would break the row.
  const safe = FORMULA_START.test(value) ? `'${value}` : value;
  return /[;"\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function buildBankExportCsv(
  batchId: string,
  lines: readonly BankExportLine[],
): string {
  const rows = lines.map((line) =>
    [
      batchId,
      line.entryType,
      line.allocationId,
      line.reversesAllocationId ?? '',
      line.reversesBatchId ?? '',
      line.bankReference,
      line.invoiceNumber,
      line.amount,
      line.currency,
      line.transferRemainder,
      line.entryAt.toISOString(),
    ]
      .map(cell)
      .join(';'),
  );
  return `${BOM}${[BANK_EXPORT_COLUMNS.join(';'), ...rows].join('\r\n')}\r\n`;
}

export function bankExportFileName(
  legalEntityId: string,
  sequence: number,
): string {
  return `bankabgleich_${legalEntityId.slice(0, 8)}_${String(sequence).padStart(4, '0')}.csv`;
}
