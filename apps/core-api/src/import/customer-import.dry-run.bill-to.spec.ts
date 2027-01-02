import { describe, expect, it } from 'vitest';
import { collectFileBillToIds } from './customer-import.file-bill-to.js';
import type { ParsedCsv } from './csv-parse.util.js';

const mapping = { external_id: 'id', bill_to_external_id: 'payer' };

function csv(rows: string[][]): ParsedCsv {
  return { headers: ['id', 'payer'], rows, delimiter: ';', sha256: 'x' };
}

describe('collectFileBillToIds', () => {
  it('flags a payer that an earlier row names, not one defined first', () => {
    const result = collectFileBillToIds(
      csv([
        ['C-1', 'P-LATE'],
        ['P-LATE', ''],
        ['P-FIRST', ''],
        ['C-2', 'P-FIRST'],
      ]),
      mapping,
    );
    expect([...result.ids]).toEqual(['C-1', 'P-LATE', 'P-FIRST', 'C-2']);
    expect([...result.payersWithEarlierDependents]).toEqual(['P-LATE']);
    expect([...result.billToById]).toEqual([
      ['C-1', 'P-LATE'],
      ['C-2', 'P-FIRST'],
    ]);
  });

  it('ignores unknown payers, blank cells and a missing bill-to column', () => {
    const rows = csv([
      ['C-1', 'MISSING'],
      [' ', ''],
    ]);
    expect(
      collectFileBillToIds(rows, mapping).payersWithEarlierDependents.size,
    ).toBe(0);
    const withoutColumn = collectFileBillToIds(rows, { external_id: 'id' });
    expect(withoutColumn.payersWithEarlierDependents.size).toBe(0);
    expect([...withoutColumn.ids]).toEqual(['C-1']);
  });
});
