import { describe, expect, it } from 'vitest';
import { computePreviewHash } from './accounting-export-hash.js';
import {
  isLeftOutOfExport,
  summarizeLeftOut,
} from './accounting-export-left-out.js';
import { readLeftOut } from './accounting-export-summary.mapper.js';
import type {
  AccountingExportBlockerCode,
  AccountingExportCandidate,
} from './accounting-export.types.js';

function candidate(
  id: string,
  codes: AccountingExportBlockerCode[],
  grossTotal: string | null = '100.00',
): AccountingExportCandidate {
  return {
    id,
    kind: 'INVOICE',
    number: `RE-${id}`,
    date: '2026-12-05',
    siteId: 'site-1',
    snapshotHash: `hash-${id}`,
    rows: [],
    grossTotal,
    blockers: codes.map((code) => ({
      code,
      message: `${code} message`,
      documentId: id,
    })),
  };
}

describe('documents left out of the export (AUT-2876)', () => {
  it.each([
    ['a cancelled invoice', ['CANCELLED_DOCUMENT']],
    ['a margin-scheme or 0 % invoice', ['UNSUPPORTED_EXPORT_TAX_MODE']],
    ['a bill the profile cannot carry', ['PURCHASE_PROFILE_UNSUPPORTED']],
    ['a bill with an unmapped rate', ['PURCHASE_TAX_RATE_UNSUPPORTED']],
  ] as const)('leaves out %s', (_name, codes) => {
    expect(isLeftOutOfExport(candidate('1', [...codes]))).toBe(true);
  });

  it.each([
    ['a missing account mapping', ['ACCOUNTING_MAPPING_INCOMPLETE']],
    ['missing ownership evidence', ['MISSING_OWNERSHIP_EVIDENCE']],
    ['no blocker', []],
    [
      'a profile limit together with a fixable mapping gap',
      ['UNSUPPORTED_EXPORT_TAX_MODE', 'ACCOUNTING_MAPPING_INCOMPLETE'],
    ],
  ] as const)('still blocks %s', (_name, codes) => {
    expect(isLeftOutOfExport(candidate('1', [...codes]))).toBe(false);
  });

  it('keeps a bill with a missing creditor account left out when the profile cannot carry it (AUT-2430)', () => {
    expect(
      isLeftOutOfExport(
        candidate('1', [
          'PURCHASE_PROFILE_UNSUPPORTED',
          'MISSING_CREDITOR_ACCOUNT',
        ]),
      ),
    ).toBe(true);
  });

  it('counts, names and sums the left-out documents', () => {
    const summary = summarizeLeftOut([
      candidate('1', ['UNSUPPORTED_EXPORT_TAX_MODE'], '16675.20'),
      candidate('2', ['CANCELLED_DOCUMENT'], '1200.00'),
      candidate('3', ['ACCOUNTING_MAPPING_INCOMPLETE'], '999.00'),
      candidate('4', [], '50.00'),
      candidate('5', ['UNSUPPORTED_EXPORT_TAX_MODE'], null),
    ]);

    expect(summary.documentCount).toBe(3);
    expect(summary.grossTotal).toBe('17875.20');
    expect(summary.documents.map((document) => document.number)).toEqual([
      'RE-1',
      'RE-2',
      'RE-5',
    ]);
    expect(summary.documents[1]).toMatchObject({
      code: 'CANCELLED_DOCUMENT',
      grossTotal: '1200.00',
      date: '2026-12-05',
    });
  });

  it('reports an empty summary when nothing is left out', () => {
    expect(summarizeLeftOut([candidate('4', [])])).toEqual({
      documentCount: 0,
      grossTotal: '0.00',
      documents: [],
    });
  });

  it('changes the preview hash when the left-out set changes, and keeps it without any', () => {
    const base = {
      legalEntityId: 'le-1',
      dateFrom: '2026-12-01',
      dateTo: '2026-12-19',
      profileVersion: 1,
      siteIds: ['site-1'],
      documents: [],
    };
    expect(computePreviewHash({ ...base, leftOutIds: [] })).toBe(
      computePreviewHash(base),
    );
    expect(computePreviewHash({ ...base, leftOutIds: ['a'] })).not.toBe(
      computePreviewHash(base),
    );
  });

  it('reads runs created before the column as nothing left out', () => {
    expect(readLeftOut(null)).toEqual({
      documentCount: 0,
      grossTotal: '0.00',
      documents: [],
    });
    expect(
      readLeftOut({ documentCount: 1, grossTotal: '5.00', documents: [] }),
    ).toMatchObject({ documentCount: 1 });
  });
});
