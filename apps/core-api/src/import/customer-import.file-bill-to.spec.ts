import { describe, expect, it, vi } from 'vitest';
import type { ParsedCsv } from './csv-parse.util.js';
import { FileBillToIndex } from './customer-import.file-bill-to.js';
import { readImportCsvFileSlices } from './import-csv-stream.util.js';
import type { ImportDryRunInput } from './import-type-handler.js';

const mapping = { external_id: 'id', bill_to_external_id: 'payer' };
const file = Buffer.from(
  [
    'id;payer',
    'PAYER-FIRST;',
    'C-1;PAYER-LATE',
    'C-CHAIN;MIDDLE',
    'C-2;PAYER-FIRST',
    'PAYER-LATE;',
    'MIDDLE;PAYER-FIRST',
    'C-3;MISSING',
  ].join('\n'),
  'utf8',
);
const batch: ParsedCsv = {
  headers: ['id', 'payer'],
  rows: [['C-3', 'MISSING']],
  delimiter: ';',
  sha256: 'synthetic-sha',
};

const readRange = (start: number, end: number) =>
  Promise.resolve(file.subarray(start, end + 1));

function input(overrides: Partial<ImportDryRunInput> = {}): ImportDryRunInput {
  return {
    tenantId: 't',
    sourceSystem: 's',
    mapping,
    options: {},
    fileSlices: () => readImportCsvFileSlices(readRange, batch.sha256, 2),
    ...overrides,
  };
}

describe('FileBillToIndex', () => {
  it('knows payers from every slice of the file, not only the batch', async () => {
    const result = await new FileBillToIndex().load(input(), batch);

    expect([...result.ids].sort()).toEqual([
      'MIDDLE',
      'PAYER-FIRST',
      'PAYER-LATE',
    ]);
    expect([...result.billToById]).toEqual([['MIDDLE', 'PAYER-FIRST']]);
    expect([...result.payersWithEarlierDependents].sort()).toEqual([
      'MIDDLE',
      'PAYER-LATE',
    ]);
  });

  it('keeps every named payer when an external id repeats with another payer', async () => {
    const repeated = Buffer.from(
      ['id;payer', 'C-1;P-1', 'C-1;P-2', 'P-1;P-3', 'P-3;'].join('\n'),
      'utf8',
    );
    const result = await new FileBillToIndex().load(
      input({
        fileSlices: () =>
          readImportCsvFileSlices(
            (start, end) => Promise.resolve(repeated.subarray(start, end + 1)),
            'repeated-sha',
            2,
          ),
      }),
      { ...batch, sha256: 'repeated-sha' },
    );

    // The planner keeps the first C-1 row, so P-1 must still be known, with its own payer.
    expect([...result.ids].sort()).toEqual(['P-1', 'P-3']);
    expect(result.billToById.get('P-1')).toBe('P-3');
  });

  it('reads the file once for all batches, and again for another mapping', async () => {
    const index = new FileBillToIndex();
    const fileSlices = vi.fn(input().fileSlices);

    await index.load(input({ fileSlices }), batch);
    await index.load(input({ fileSlices }), batch);
    expect(fileSlices).toHaveBeenCalledTimes(1);

    await index.load(
      input({ fileSlices, mapping: { ...mapping, external_id: 'payer' } }),
      batch,
    );
    expect(fileSlices).toHaveBeenCalledTimes(2);
  });

  it('reads the file again after a failed read', async () => {
    const index = new FileBillToIndex();
    const failing = input({
      fileSlices: () =>
        readImportCsvFileSlices(
          () => Promise.reject(new Error('storage down')),
          batch.sha256,
        ),
    });

    await expect(index.load(failing, batch)).rejects.toThrow('storage down');
    await expect(index.load(input(), batch)).resolves.toMatchObject({
      billToById: new Map([['MIDDLE', 'PAYER-FIRST']]),
    });
  });

  it('does not read the file without a bill-to column', async () => {
    const fileSlices = vi.fn(input().fileSlices);

    await new FileBillToIndex().load(
      input({ fileSlices, mapping: { external_id: 'id' } }),
      batch,
    );

    expect(fileSlices).not.toHaveBeenCalled();
  });
});
