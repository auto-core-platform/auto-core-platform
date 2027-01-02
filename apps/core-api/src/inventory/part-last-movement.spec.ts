import { describe, expect, it } from 'vitest';
import { Prisma, TransactionType } from '@prisma/client';
import {
  groupPartMovements,
  type PartHistoryRow,
  type PartLedgerRow,
  summarizePartMovements,
} from './part-last-movement.js';

const row = (
  type: TransactionType,
  quantity: number,
  createdAt: string,
  overrides: Partial<PartLedgerRow> = {},
): PartLedgerRow => ({
  item_id: 'part-1',
  quantity: new Prisma.Decimal(quantity),
  type,
  reference_id: null,
  movement_group_id: null,
  reversal_of_transaction_id: null,
  createdAt: new Date(createdAt),
  ...overrides,
});

const history = (
  lastIssue: string | null,
  lastReceipt: string | null,
  firstReceipt: string | null,
): PartHistoryRow => {
  const day = (value: string | null) =>
    value ? new Date(`${value}T00:00:00.000Z`) : null;
  return {
    catalog_item_id: 'part-1',
    last_issue_date: day(lastIssue),
    last_receipt_date: day(lastReceipt),
    first_receipt_date: day(firstReceipt),
  };
};

const summarize = (rows: PartLedgerRow[], historyRows: PartHistoryRow[] = []) =>
  summarizePartMovements(
    groupPartMovements(rows),
    historyRows,
    'Europe/Vienna',
  ).get('part-1');

describe('summarizePartMovements (AUT-4904)', () => {
  it('takes the later last dates and the earlier first receipt of ACP and history', () => {
    const taken = history('2020-05-04', '2020-03-02', '2015-01-02');
    expect(
      summarize(
        [
          row('PURCHASE_RECEIPT', 5, '2026-11-02T10:00:00Z'),
          row('PURCHASE_RECEIPT', 5, '2026-11-20T10:00:00Z'),
          row('SALE_ISSUE', -1, '2026-11-21T10:00:00Z'),
          row('WORKSHOP_CONSUMPTION', -1, '2026-11-25T10:00:00Z'),
        ],
        [taken],
      ),
    ).toEqual({
      lastIssue: '2026-11-25',
      lastReceipt: '2026-11-20',
      firstReceipt: '2015-01-02',
      beforeAcp: true,
    });
  });

  it('keeps taken-over dates that are later than the ACP movement', () => {
    expect(
      summarize(
        [
          row('PURCHASE_RECEIPT', 5, '2026-10-02T10:00:00Z'),
          row('SALE_ISSUE', -1, '2026-10-03T10:00:00Z'),
        ],
        [history('2026-10-20', '2026-10-21', '2026-10-21')],
      ),
    ).toEqual({
      lastIssue: '2026-10-20',
      lastReceipt: '2026-10-21',
      firstReceipt: '2026-10-02',
      beforeAcp: true,
    });
  });

  it('does not count the opening stock as a receipt', () => {
    expect(
      summarize([row('INITIAL_BALANCE', 5, '2026-11-01T10:00:00Z')]),
    ).toEqual({
      lastIssue: null,
      lastReceipt: null,
      firstReceipt: null,
      beforeAcp: true,
    });
  });

  it('marks a part with movements in ACP only as not older than ACP', () => {
    expect(
      summarize([row('PURCHASE_RECEIPT', 5, '2026-11-01T10:00:00Z')]),
    ).toMatchObject({ lastReceipt: '2026-11-01', beforeAcp: false });
  });

  it('answers for a part that has history but no ledger row', () => {
    expect(summarize([], [history('2020-05-04', null, null)])).toEqual({
      lastIssue: '2020-05-04',
      lastReceipt: null,
      firstReceipt: null,
      beforeAcp: true,
    });
  });

  it('uses the day of the site time zone', () => {
    expect(
      summarize([row('SALE_ISSUE', -1, '2026-11-30T23:30:00Z')])?.lastIssue,
    ).toBe('2026-12-01');
  });

  it('keeps the date of an undone issue and ignores the undo and a return', () => {
    expect(
      summarize([
        row('WORKSHOP_CONSUMPTION', -1, '2026-11-02T10:00:00Z'),
        row('WORKSHOP_CONSUMPTION', 1, '2026-11-05T10:00:00Z'),
        row('SALE_ISSUE', 1, '2026-11-06T10:00:00Z'),
      ]),
    ).toMatchObject({ lastIssue: '2026-11-02', lastReceipt: null });
  });

  it('counts a transfer from another site, not a move within the site', () => {
    expect(
      summarize([
        row('TRANSFER_IN', 2, '2026-11-02T10:00:00Z', {
          reference_id: 'OTHER-SITE',
        }),
        row('TRANSFER_OUT', -2, '2026-11-09T10:00:00Z', {
          movement_group_id: 'MOVE-1',
        }),
        row('TRANSFER_IN', 2, '2026-11-09T10:00:00Z', {
          movement_group_id: 'MOVE-1',
        }),
      ]),
    ).toMatchObject({ lastIssue: null, lastReceipt: '2026-11-02' });
  });

  it('ignores corrections and reversals', () => {
    expect(
      summarize([
        row('ADJUSTMENT', -1, '2026-11-02T10:00:00Z'),
        row('ADJUSTMENT', 1, '2026-11-03T10:00:00Z'),
        row('PURCHASE_RECEIPT', 1, '2026-11-04T10:00:00Z', {
          reversal_of_transaction_id: 'tx-1',
        }),
        row('PURCHASE_RECEIPT', -1, '2026-11-05T10:00:00Z'),
      ]),
    ).toEqual({
      lastIssue: null,
      lastReceipt: null,
      firstReceipt: null,
      beforeAcp: false,
    });
  });
});
