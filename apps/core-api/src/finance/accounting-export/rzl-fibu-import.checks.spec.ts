import { describe, expect, it } from 'vitest';
import { allocationRulesForProfile } from './accounting-export-allocation-rules.js';
import type {
  AccountingExportBookingRow,
  AccountingExportCandidate,
} from './accounting-export.types.js';
import { withRzlFileIssues } from './rzl-fibu-import.checks.js';

const steuercodes = { vat20: '20', icSupply: '2', reverseCharge: '1' };

function candidate(
  overrides: Partial<AccountingExportBookingRow>,
): AccountingExportCandidate {
  return {
    id: 'doc-1',
    kind: 'INVOICE',
    number: 'RE-2026-0001',
    date: '2026-01-10',
    siteId: 'site-1',
    snapshotHash: 'hash',
    blockers: [],
    rows: [
      {
        documentId: 'doc-1',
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
      },
    ],
  };
}

const codes = (result: AccountingExportCandidate) =>
  result.blockers.map((blocker) => blocker.code);

describe('RZL file checks', () => {
  it('leaves a bookable document unchanged', () => {
    const bookable = candidate({});

    expect(withRzlFileIssues(bookable, steuercodes)).toBe(bookable);
  });

  it.each([
    ['a missing account', { debtorAccount: '' }],
    ['a non-numeric account', { revenueAccount: '8400a' }],
  ])('blocks %s', (_label, overrides) => {
    const result = withRzlFileIssues(candidate(overrides), steuercodes);

    expect(codes(result)).toEqual(['ACCOUNTING_MAPPING_INCOMPLETE']);
    expect(result.blockers[0]).toMatchObject({
      documentId: 'doc-1',
      documentNumber: 'RE-2026-0001',
    });
  });

  it('blocks a Steuercode longer than the 2 digits of the file', () => {
    const result = withRzlFileIssues(candidate({}), { vat20: '200' });

    expect(codes(result)).toEqual(['ACCOUNTING_MAPPING_INCOMPLETE']);
  });

  it.each(['IC_SUPPLY', 'REVERSE_CHARGE'] as const)(
    'leaves out an %s document without the VAT ID of the buyer',
    (taxCase) => {
      const without = { taxCase, tax: '0.00', taxRate: '0.00' };

      expect(codes(withRzlFileIssues(candidate(without), steuercodes))).toEqual(
        ['UNSUPPORTED_EXPORT_TAX_MODE'],
      );
      expect(
        codes(
          withRzlFileIssues(
            candidate({ ...without, customerVatId: 'ATU12345675' }),
            steuercodes,
          ),
        ),
      ).toEqual([]);
    },
  );

  it('leaves out a taxed intra-community bill', () => {
    const result = withRzlFileIssues(
      candidate({
        documentKind: 'PURCHASE_INVOICE',
        polarity: 'H',
        taxCode: 'INTRA_COMMUNITY',
      }),
      steuercodes,
    );

    expect(codes(result)).toEqual(['PURCHASE_RATED_LINE_NOT_EXPORTABLE']);
  });

  it('is part of the RZL rules only', () => {
    expect(
      allocationRulesForProfile('ACP-RZL-AT-EUR-1', {}).candidateCheck,
    ).toBeDefined();
    expect(
      allocationRulesForProfile('ACP-BMD-AT-EUR-1', {}).candidateCheck,
    ).toBeUndefined();
  });
});
