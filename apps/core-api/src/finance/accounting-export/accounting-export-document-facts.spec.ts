import { describe, expect, it } from 'vitest';
import { readSnapshotDocumentFacts } from './accounting-export-document-facts.js';

describe('readSnapshotDocumentFacts', () => {
  it('prefers the company name and reads the frozen gross total', () => {
    expect(
      readSnapshotDocumentFacts(
        {
          customer: {
            company_name: 'Muster GmbH',
            first_name: 'Max',
            last_name: 'Muster',
          },
          total_gross: '18900.00',
        },
        1,
      ),
    ).toEqual({ partyName: 'Muster GmbH', grossTotal: '18900.00' });
  });

  it('falls back to the person name and negates credit notes', () => {
    expect(
      readSnapshotDocumentFacts(
        {
          customer: { company_name: null, first_name: 'Erika', last_name: 'M' },
          total_gross: '50.00',
        },
        -1,
      ),
    ).toEqual({ partyName: 'Erika M', grossTotal: '-50.00' });
  });

  it('returns nulls for an incomplete or foreign snapshot', () => {
    const empty = { partyName: null, grossTotal: null };
    expect(readSnapshotDocumentFacts(null, 1)).toEqual(empty);
    expect(readSnapshotDocumentFacts({ total_gross: 'x' }, 1)).toEqual(empty);
  });
});
