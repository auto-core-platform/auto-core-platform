import { describe, expect, it } from 'vitest';
import { DEFAULT_DE_PROFILE_CODE } from '../accounting-profile/accounting-profile.codes.js';
import type { ValidatedExportContext } from './accounting-export-context.js';
import { planAccountingExport } from './accounting-export-plan.js';
import { groupBookingRows } from './accounting-export-row-grouping.js';
import type {
  AccountingExportBookingRow,
  AccountingExportCandidate,
} from './accounting-export.types.js';

function row(
  lineId: string,
  overrides: Partial<AccountingExportBookingRow> = {},
): AccountingExportBookingRow {
  return {
    documentId: 'inv-1',
    documentKind: 'INVOICE',
    documentNumber: 'RE-2026-0078',
    documentDate: '2026-11-10',
    lineId,
    polarity: 'S',
    net: '10.01',
    tax: '2.00',
    taxRate: '20.00',
    gross: '12.01',
    debtorAccount: '20000',
    revenueAccount: '8400',
    buKey: null,
    bookingText: 'Rechnung RE-2026-0078',
    ...overrides,
  };
}

const lines = [row('l-1'), row('l-2'), row('l-3')];

describe('AUT-2904: grouped booking rows', () => {
  it('books three equal lines as one row with the same sums to the cent', () => {
    expect(groupBookingRows(lines, {})).toEqual([
      row('l-1', { net: '30.03', tax: '6.00', gross: '36.03' }),
    ]);
  });

  it.each<[string, Partial<AccountingExportBookingRow>]>([
    ['account', { revenueAccount: '8300' }],
    ['tax rate', { taxRate: '10.00' }],
    ['BU key', { buKey: '9' }],
    ['booking side', { polarity: 'H', lineReversed: true }],
    ['document', { documentId: 'inv-2' }],
    ['rounding tax code', { roundingSteuercode: '0' }],
  ])('keeps rows apart that differ in %s', (_name, difference) => {
    expect(
      groupBookingRows([row('l-1'), row('l-2', difference)], {}),
    ).toHaveLength(2);
  });

  it.each(['CREDIT_NOTE', 'CREDIT_NOTE_REVERSAL'] as const)(
    'groups the lines of a %s too',
    (documentKind) => {
      const creditLines = lines.map((line) => ({ ...line, documentKind }));

      expect(groupBookingRows(creditLines, null)).toHaveLength(1);
    },
  );

  it('leaves other kinds as they are', () => {
    const payments = lines.map((line) => ({
      ...line,
      documentKind: 'CUSTOMER_PAYMENT' as const,
    }));

    expect(groupBookingRows(payments, {})).toEqual(payments);
  });

  it('keeps one row per line when the profile asks for it', () => {
    expect(groupBookingRows(lines, { bookingRowsPerLine: true })).toEqual(
      lines,
    );
  });

  it('returns no rows for no documents', () => {
    expect(groupBookingRows([], {})).toEqual([]);
  });

  it('keeps every line id in the manifest of the run', () => {
    const candidate: AccountingExportCandidate = {
      id: 'inv-1',
      kind: 'INVOICE',
      number: 'RE-2026-0078',
      date: '2026-11-10',
      siteId: 'site-1',
      snapshotHash: 'hash',
      rows: lines,
      blockers: [],
    };
    const context = {
      profile: {
        version: 1,
        profile_code: DEFAULT_DE_PROFILE_CODE,
        serializer_params: {},
      },
      sites: [],
      candidates: [candidate],
      leftOut: { documents: [] },
      ownershipBlockers: [],
      profileBlockers: [],
    } as unknown as ValidatedExportContext;

    const plan = planAccountingExport(
      { legalEntityId: 'le-1', dateFrom: '2026-11-01', dateTo: '2026-11-30' },
      context,
    );

    expect(plan.bookingRows).toHaveLength(1);
    expect(plan.manifest[0].lineIds).toEqual(['l-1', 'l-2', 'l-3']);
  });
});
