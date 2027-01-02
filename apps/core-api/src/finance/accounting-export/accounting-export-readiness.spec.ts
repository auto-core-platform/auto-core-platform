import { describe, expect, it } from 'vitest';
import type { AccountingExportSite } from './accounting-export-scope.js';
import { UNLISTED_BLOCKER_CODES } from './accounting-export-codes.js';
import type {
  AccountingExportBlocker,
  AccountingExportBlockerCode,
  AccountingExportCandidate,
  AccountingExportDocumentKind,
} from './accounting-export.types.js';
import {
  accountingExportDocumentHref,
  buildAccountingExportReadiness,
  type AccountingExportReadinessSortDirection,
  type AccountingExportReadinessSortField,
} from './accounting-export-readiness.js';

const SITES: AccountingExportSite[] = [
  { id: 'site-berlin', code: 'DE-BER', name: 'Berlin Branch', isActive: true },
];

const hrefFor = (kind: AccountingExportDocumentKind, id: string) =>
  kind === 'INVOICE' ? `/sales/invoices/${id}` : `/finance/credit-notes/${id}`;

function blocker(
  code: AccountingExportBlockerCode,
  documentId: string,
  message = `${code} message`,
): AccountingExportBlocker {
  return {
    code,
    message,
    documentId,
    documentKind: 'INVOICE',
    documentNumber: `${documentId}-number`,
  };
}

function candidate(
  id: string,
  overrides: Partial<AccountingExportCandidate> = {},
): AccountingExportCandidate {
  return {
    id,
    kind: 'INVOICE',
    number: `RE-2026-${id}`,
    date: '2026-03-05',
    siteId: 'site-berlin',
    snapshotHash: `hash-${id}`,
    rows: [],
    blockers: [],
    ...overrides,
  };
}

function build(
  candidates: AccountingExportCandidate[],
  overrides: Partial<Parameters<typeof buildAccountingExportReadiness>[0]> = {},
) {
  return buildAccountingExportReadiness({
    candidates,
    ownershipBlockers: [],
    sites: SITES,
    filters: {},
    page: 1,
    limit: 25,
    hrefFor,
    ...overrides,
  });
}

// Mirrors the e2e mixed-period fixture: two v2 DE invoices (exportable),
// a v1 legacy invoice, an AT invoice, and a v2 DE credit note (exportable).
// Candidates arrive sorted by date from the loader, so the fixture does too.
function mixedPeriod(): AccountingExportCandidate[] {
  return [
    candidate('inv-de-1', { date: '2026-03-05' }),
    candidate('inv-v1', {
      date: '2026-03-10',
      blockers: [blocker('LEGACY_DOCUMENT_UNSUPPORTED', 'inv-v1')],
    }),
    candidate('inv-at', {
      date: '2026-03-12',
      blockers: [blocker('UNSUPPORTED_EXPORT_COUNTRY', 'inv-at')],
    }),
    candidate('inv-de-2', { date: '2026-03-20' }),
    candidate('cn-de', {
      kind: 'CREDIT_NOTE',
      number: 'CN-2026-0001',
      date: '2026-03-25',
    }),
  ];
}

describe('buildAccountingExportReadiness', () => {
  it('counts exportable and blocked documents overall and per document kind', () => {
    const view = build(mixedPeriod());

    expect(view.summary).toMatchObject({
      documentCount: 5,
      exportableCount: 3,
      blockedCount: 2,
    });
    expect(
      view.summary.documentKinds.map((row) => [
        row.kind,
        row.documentCount,
        row.exportableCount,
        row.blockedCount,
      ]),
    ).toEqual([
      ['INVOICE', 4, 2, 2],
      ['CREDIT_NOTE', 1, 1, 0],
      ['CREDIT_NOTE_REVERSAL', 0, 0, 0],
      ['STOCK_ADJUSTMENT', 0, 0, 0],
      ['PURCHASE_INVOICE', 0, 0, 0],
      ['VENDOR_CREDIT_NOTE', 0, 0, 0],
      ['WRITE_OFF', 0, 0, 0],
      ['VEHICLE_PURCHASE', 0, 0, 0],
      ['VEHICLE_PURCHASE_OFFSET', 0, 0, 0],
      ['VEHICLE_TRADE_IN_CORRECTION', 0, 0, 0],
      ['VEHICLE_TRADE_IN_RETURN', 0, 0, 0],
      ['VEHICLE_PREPARATION_COST', 0, 0, 0],
      ['VEHICLE_COST_OF_SALE', 0, 0, 0],
      ['CUSTOMER_PAYMENT', 0, 0, 0],
      ['CUSTOMER_REFUND', 0, 0, 0],
      ['CUSTOMER_OFFSET', 0, 0, 0],
    ]);
    expect(UNLISTED_BLOCKER_CODES).toEqual({});
  });

  it('counts a document once per reason even when several lines raise the same blocker', () => {
    const view = build([
      candidate('inv-a', {
        blockers: [
          blocker('UNSUPPORTED_EXPORT_COUNTRY', 'inv-a', 'DE only (line 1)'),
          blocker('UNSUPPORTED_EXPORT_COUNTRY', 'inv-a', 'DE only (line 2)'),
          blocker('ACCOUNTING_MAPPING_INCOMPLETE', 'inv-a'),
        ],
      }),
      candidate('inv-b', {
        blockers: [blocker('UNSUPPORTED_EXPORT_COUNTRY', 'inv-b')],
      }),
    ]);

    expect(view.summary.reasons).toEqual([
      { code: 'UNSUPPORTED_EXPORT_COUNTRY', documentCount: 2 },
      { code: 'ACCOUNTING_MAPPING_INCOMPLETE', documentCount: 1 },
    ]);
    expect(view.data[0].blockers).toEqual([
      { code: 'UNSUPPORTED_EXPORT_COUNTRY', message: 'DE only (line 1)' },
      {
        code: 'ACCOUNTING_MAPPING_INCOMPLETE',
        message: 'ACCOUNTING_MAPPING_INCOMPLETE message',
      },
    ]);
  });

  it('orders reasons by document count, then by code', () => {
    const view = build([
      candidate('a', {
        blockers: [
          blocker('UNSUPPORTED_EXPORT_COUNTRY', 'a'),
          blocker('LEGACY_DOCUMENT_UNSUPPORTED', 'a'),
        ],
      }),
      candidate('b', {
        blockers: [blocker('LEGACY_DOCUMENT_UNSUPPORTED', 'b')],
      }),
      candidate('c', { blockers: [blocker('CANCELLED_DOCUMENT', 'c')] }),
    ]);

    expect(view.summary.reasons).toEqual([
      { code: 'LEGACY_DOCUMENT_UNSUPPORTED', documentCount: 2 },
      { code: 'CANCELLED_DOCUMENT', documentCount: 1 },
      { code: 'UNSUPPORTED_EXPORT_COUNTRY', documentCount: 1 },
    ]);
  });

  it('filters documents by reason and by document kind', () => {
    const byReason = build(mixedPeriod(), {
      filters: { reason: 'UNSUPPORTED_EXPORT_COUNTRY' },
    });
    expect(byReason.data.map((document) => document.id)).toEqual(['inv-at']);
    expect(byReason.meta.total).toBe(1);

    const byKind = build(mixedPeriod(), {
      filters: { documentKind: 'CREDIT_NOTE' },
    });
    expect(byKind.data.map((document) => document.id)).toEqual(['cn-de']);
    expect(byKind.data[0].status).toBe('EXPORTABLE');
  });

  it('lists blocked documents first by default, each group in loader order', () => {
    expect(build(mixedPeriod()).data.map((document) => document.id)).toEqual([
      'inv-v1',
      'inv-at',
      'inv-de-1',
      'inv-de-2',
      'cn-de',
    ]);
  });

  it('filters by status, so the blocked list matches the blocked count', () => {
    const blocked = build(mixedPeriod(), { filters: { status: 'BLOCKED' } });
    expect(blocked.data.map((document) => document.id)).toEqual([
      'inv-v1',
      'inv-at',
    ]);
    expect(blocked.meta.total).toBe(blocked.summary.blockedCount);

    const exportable = build(mixedPeriod(), {
      filters: { status: 'EXPORTABLE' },
    });
    expect(exportable.meta.total).toBe(exportable.summary.exportableCount);
    expect(exportable.data.map((document) => document.status)).not.toContain(
      'BLOCKED',
    );
  });

  it('returns an empty list when a status filter matches nothing', () => {
    const view = build([candidate('inv-ok')], {
      filters: { status: 'BLOCKED' },
    });
    expect(view.data).toEqual([]);
    expect(view.meta).toMatchObject({ total: 0, pageCount: 1 });
  });

  it('keeps summary counts unfiltered when filters narrow the list', () => {
    const view = build(mixedPeriod(), {
      filters: { reason: 'LEGACY_DOCUMENT_UNSUPPORTED' },
    });

    expect(view.data.map((document) => document.id)).toEqual(['inv-v1']);
    expect(view.summary.documentCount).toBe(5);
    expect(view.summary.blockedCount).toBe(2);
  });

  it('searches number, type, status, date and site case-insensitively, not reason codes', () => {
    const idsFor = (search: string) =>
      build(mixedPeriod(), { filters: { search } }).data.map(
        (document) => document.id,
      );

    expect(idsFor('cn-2026')).toEqual(['cn-de']);
    expect(idsFor('CREDIT NOTE')).toEqual(['cn-de']);
    expect(idsFor('2026-03-12')).toEqual(['inv-at']);
    // The Date column shows "12 Mar 2026", so that text matches too.
    expect(idsFor('12 mar 2026')).toEqual(['inv-at']);
    expect(idsFor('05 Mar 2026')).toEqual(['inv-de-1']);
    expect(idsFor('de-ber')).toHaveLength(5);
    expect(idsFor('blocked')).toEqual(['inv-v1', 'inv-at']);
    // Reasons are narrowed with the reason filter, so codes are not searched.
    expect(idsFor('legacy_document')).toEqual([]);
  });

  it('sorts by the requested column and keeps the loader order for equal values', () => {
    const idsSortedBy = (
      sortField: AccountingExportReadinessSortField,
      sortDirection: AccountingExportReadinessSortDirection,
    ) =>
      build(mixedPeriod(), { sortField, sortDirection }).data.map(
        (document) => document.id,
      );

    expect(idsSortedBy('date', 'asc')).toEqual([
      'inv-de-1',
      'inv-v1',
      'inv-at',
      'inv-de-2',
      'cn-de',
    ]);
    expect(idsSortedBy('date', 'desc')).toEqual([
      'cn-de',
      'inv-de-2',
      'inv-at',
      'inv-v1',
      'inv-de-1',
    ]);
    expect(idsSortedBy('number', 'asc')).toEqual([
      'cn-de',
      'inv-at',
      'inv-de-1',
      'inv-de-2',
      'inv-v1',
    ]);
    expect(idsSortedBy('kind', 'asc')).toEqual([
      'cn-de',
      'inv-de-1',
      'inv-v1',
      'inv-at',
      'inv-de-2',
    ]);
    expect(idsSortedBy('status', 'asc')).toEqual([
      'inv-v1',
      'inv-at',
      'inv-de-1',
      'inv-de-2',
      'cn-de',
    ]);
    expect(idsSortedBy('site', 'desc')).toEqual([
      'inv-de-1',
      'inv-v1',
      'inv-at',
      'inv-de-2',
      'cn-de',
    ]);
  });

  it('pages after sorting', () => {
    const view = build(mixedPeriod(), {
      sortField: 'date',
      sortDirection: 'desc',
      page: 1,
      limit: 2,
    });

    expect(view.data.map((document) => document.id)).toEqual([
      'cn-de',
      'inv-de-2',
    ]);
    expect(view.meta.total).toBe(5);
  });

  it('paginates the filtered documents and reports total and page count', () => {
    const view = build(mixedPeriod(), {
      sortField: 'date',
      page: 2,
      limit: 2,
    });

    expect(view.meta).toEqual({ total: 5, page: 2, limit: 2, pageCount: 3 });
    expect(view.data.map((document) => document.id)).toEqual([
      'inv-at',
      'inv-de-2',
    ]);
  });

  it('keeps every ownership blocker as the loader returns it, redacted or not', () => {
    const ownershipBlockers: AccountingExportBlocker[] = [
      blocker('MISSING_OWNERSHIP_EVIDENCE', 'inv-not-listed'),
      {
        code: 'MISSING_OWNERSHIP_EVIDENCE',
        message:
          'A document in the selected period has incomplete ownership evidence.',
      },
    ];

    const view = build(mixedPeriod(), { ownershipBlockers });

    expect(view.tenantWideBlockers).toEqual(ownershipBlockers);
  });

  it('links each listed document to its in-app page and resolves its site', () => {
    const view = build(mixedPeriod());

    expect(view.data.find((document) => document.id === 'cn-de')).toMatchObject(
      {
        href: '/finance/credit-notes/cn-de',
        site: { id: 'site-berlin', code: 'DE-BER', name: 'Berlin Branch' },
      },
    );
    expect(view.data.find((document) => document.id === 'inv-at')?.href).toBe(
      '/sales/invoices/inv-at',
    );
  });

  it('reports no site for a document without one', () => {
    const view = build([candidate('inv-unsited', { siteId: '' })]);

    expect(view.data[0].site).toBeNull();
  });

  describe('customer and gross total (AUT-1299)', () => {
    const documents = () => [
      candidate('0001', {
        number: 'RE-2026-0001',
        partyName: 'Gewaehrleistung GmbH',
        grossTotal: '18900.00',
        blockers: [blocker('MISSING_OWNERSHIP_EVIDENCE', '0001')],
      }),
      candidate('0005', {
        number: 'RE-2026-0005',
        partyName: 'Erika Mustermann',
        grossTotal: '50.00',
        blockers: [blocker('CANCELLED_DOCUMENT', '0005')],
      }),
      candidate('0006', {
        number: 'RE-2026-0006',
        partyName: 'Hans Beispiel',
        grossTotal: '1250.50',
      }),
      candidate('cn', {
        kind: 'CREDIT_NOTE',
        number: 'GS-2026-0001',
        partyName: null,
        grossTotal: '-100.00',
      }),
    ];

    it('lists customer and gross total per document', () => {
      const view = build(documents());

      expect(view.data.find((d) => d.id === '0001')).toMatchObject({
        partyName: 'Gewaehrleistung GmbH',
        grossTotal: '18900.00',
      });
      expect(view.data.find((d) => d.id === 'cn')).toMatchObject({
        partyName: null,
        grossTotal: '-100.00',
      });
    });

    it('sums gross for exportable and blocked documents, before filters', () => {
      const view = build(documents(), { filters: { search: '0001' } });

      expect(view.summary.blockedGross).toBe('18950.00');
      expect(view.summary.exportableGross).toBe('1150.50');
    });

    it('sorts by gross amount numerically and by customer', () => {
      const ids = (field: 'gross' | 'party', direction: 'asc' | 'desc') =>
        build(documents(), {
          sortField: field,
          sortDirection: direction,
        }).data.map((d) => d.id);

      expect(ids('gross', 'desc')).toEqual(['0001', '0006', '0005', 'cn']);
      expect(ids('party', 'asc')).toEqual(['cn', '0005', '0001', '0006']);
    });

    it('finds a document by customer name, case-insensitively', () => {
      const view = build(documents(), {
        filters: { search: 'gewaehrleistung' },
      });

      expect(view.data.map((d) => d.id)).toEqual(['0001']);
    });

    it('finds a document by amount in both spellings', () => {
      const ids = (search: string) =>
        build(documents(), { filters: { search } }).data.map((d) => d.id);

      expect(ids('18900.00')).toEqual(['0001']);
      expect(ids('18.900,00')).toEqual(['0001']);
      expect(ids('1.250,50')).toEqual(['0006']);
    });

    it('ignores separators in the document number but stays exact', () => {
      const ids = (search: string) =>
        build(documents(), { filters: { search } }).data.map((d) => d.id);

      expect(ids('RE 2026 0005')).toEqual(['0005']);
      expect(ids('re20260005')).toEqual(['0005']);
      expect(ids('RE 2026 0055')).toEqual([]);
    });
  });
});

describe('AUT-1308: document links', () => {
  it('links a stock adjustment to its item ledger with the movement', () => {
    expect(
      accountingExportDocumentHref('STOCK_ADJUSTMENT', 'tx-1', 'item-1'),
    ).toBe('/inventory/item-1/ledger?movement=tx-1');
  });

  it('falls back to the inventory list when the item is unknown', () => {
    expect(accountingExportDocumentHref('STOCK_ADJUSTMENT', 'tx-1')).toBe(
      '/inventory',
    );
  });

  it('keeps invoice and credit note links unchanged', () => {
    expect(accountingExportDocumentHref('INVOICE', 'inv-1')).toBe(
      '/sales/invoices/inv-1',
    );
    expect(accountingExportDocumentHref('CREDIT_NOTE', 'cn-1')).toBe(
      '/finance/credit-notes/cn-1',
    );
  });

  it('passes the candidate item id to hrefFor', () => {
    const calls: unknown[][] = [];
    const view = buildAccountingExportReadiness({
      candidates: [
        {
          id: 'tx-1',
          kind: 'STOCK_ADJUSTMENT',
          number: 'BV-1',
          date: '2026-12-02',
          siteId: 'site-berlin',
          inventoryItemId: 'item-9',
          snapshotHash: 'h',
          rows: [],
          blockers: [],
        },
      ],
      ownershipBlockers: [],
      sites: SITES,
      filters: {},
      page: 1,
      limit: 25,
      hrefFor: (...args) => {
        calls.push(args);
        return accountingExportDocumentHref(...args);
      },
    });
    expect(calls).toEqual([['STOCK_ADJUSTMENT', 'tx-1', 'item-9']]);
    expect(view.data[0].href).toBe('/inventory/item-9/ledger?movement=tx-1');
  });
});

describe('buildAccountingExportReadiness with a profile of the wrong country', () => {
  const mismatch: AccountingExportBlocker = {
    code: 'EXPORT_PROFILE_COUNTRY_MISMATCH',
    message:
      'Export profile DATEV (Germany) does not match the legal entity in Austria. Choose RZL or BMD.',
  };

  it('reports one tenant-wide blocker and marks each country blocker as a consequence of the profile', () => {
    const view = build(
      [
        candidate('inv-1', {
          blockers: [blocker('UNSUPPORTED_EXPORT_COUNTRY', 'inv-1')],
        }),
        candidate('inv-2', {
          blockers: [
            blocker('UNSUPPORTED_EXPORT_COUNTRY', 'inv-2'),
            blocker('UNSUPPORTED_EXPORT_TAX_MODE', 'inv-2'),
          ],
        }),
      ],
      { profileCountryMismatch: mismatch },
    );

    expect(view.tenantWideBlockers).toEqual([mismatch]);
    expect(
      view.data.flatMap((doc) => doc.blockers.map((b) => b.code)),
    ).not.toContain('UNSUPPORTED_EXPORT_COUNTRY');
    expect(view.data.every((doc) => doc.status === 'BLOCKED')).toBe(true);
    expect(view.summary.reasons).toEqual([
      { code: 'EXPORT_PROFILE_COUNTRY_MISMATCH', documentCount: 2 },
      { code: 'UNSUPPORTED_EXPORT_TAX_MODE', documentCount: 1 },
    ]);
  });

  it('keeps the ownership blockers after the mismatch blocker', () => {
    const ownership = blocker('MISSING_OWNERSHIP_EVIDENCE', 'inv-9');
    const view = build([], {
      profileCountryMismatch: mismatch,
      ownershipBlockers: [ownership],
    });

    expect(view.tenantWideBlockers).toEqual([mismatch, ownership]);
  });

  it('leaves documents unchanged when the profile matches', () => {
    const view = build(
      [
        candidate('inv-1', {
          blockers: [blocker('UNSUPPORTED_EXPORT_COUNTRY', 'inv-1')],
        }),
      ],
      { profileCountryMismatch: null },
    );

    expect(view.tenantWideBlockers).toEqual([]);
    expect(view.data[0].blockers.map((b) => b.code)).toEqual([
      'UNSUPPORTED_EXPORT_COUNTRY',
    ]);
  });
});
