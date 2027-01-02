import { describe, expect, it } from 'vitest';
import { Prisma, type TransactionType } from '@prisma/client';
import {
  groupPartMovements,
  type PartHistoryRow,
  type PartLedgerRow,
} from '../inventory/part-last-movement.js';
import { listSlowMovers } from './workshop-kpi-slow-movers.js';

const TO = '2026-12-31';

const row = (
  itemId: string,
  type: TransactionType,
  quantity: number,
  createdAt: string,
): PartLedgerRow => ({
  item_id: itemId,
  quantity: new Prisma.Decimal(quantity),
  type,
  reference_id: null,
  movement_group_id: null,
  reversal_of_transaction_id: null,
  createdAt: new Date(`${createdAt}T10:00:00.000Z`),
});

const history = (
  itemId: string,
  lastIssue: string | null,
  lastReceipt: string | null = null,
): PartHistoryRow => ({
  catalog_item_id: itemId,
  last_issue_date: lastIssue ? new Date(lastIssue) : null,
  last_receipt_date: lastReceipt ? new Date(lastReceipt) : null,
  first_receipt_date: null,
});

const opening = (itemId: string) => row(itemId, 'INITIAL_BALANCE', 5, TO);

/** Every part of the ledger is on stock; `values` sets a stock value other than 50 (null: unvalued). */
function list(
  ledgerRows: PartLedgerRow[],
  historyRows: PartHistoryRow[] = [],
  values: Record<string, number | null> = {},
  monthlyPartIds: string[] = [],
) {
  const itemIds = [...new Set(ledgerRows.map((entry) => entry.item_id))];
  return listSlowMovers({
    stockByItem: new Map(
      itemIds.map((id) => [
        id,
        {
          quantity: new Prisma.Decimal(5),
          stockValue: new Prisma.Decimal(values[id] ?? 50),
          unvalued: values[id] === null,
        },
      ]),
    ),
    catalogById: new Map(
      itemIds.map((id) => [id, { sku: id.toUpperCase(), name: id }]),
    ),
    movementGroups: groupPartMovements(ledgerRows),
    historyRows,
    monthlyPartIds,
    to: TO,
    timeZone: 'Europe/Vienna',
  });
}

describe('listSlowMovers (AUT-4904)', () => {
  it('lists a part last sold six years ago on the day of the opening stock', () => {
    expect(list([opening('old')], [history('old', '2020-12-31')])).toEqual([
      {
        catalog_item_id: 'old',
        sku: 'OLD',
        name: 'old',
        quantity_on_hand: '5.000',
        stock_value: '50.00',
        days_since_last_issue: 2191,
        last_issue_unknown: false,
        last_receipt_date: null,
      },
    ]);
  });

  it('drops the same part once it is sold in ACP', () => {
    expect(
      list(
        [opening('old'), row('old', 'SALE_ISSUE', -1, TO)],
        [history('old', '2020-12-31')],
      ),
    ).toEqual([]);
  });

  it.each([
    ['opening stock without a dates row', []],
    ['history without a last issue', [history('old', null, '2020-01-02')]],
  ])('lists %s as unknown, not as new', (_name, historyRows) => {
    expect(list([opening('old')], historyRows)).toEqual([
      expect.objectContaining({
        days_since_last_issue: null,
        last_issue_unknown: true,
      }),
    ]);
  });

  it('leaves out a part with a real receipt ten days ago, in ACP or taken over', () => {
    expect(
      list(
        [
          opening('acp'),
          row('acp', 'PURCHASE_RECEIPT', 1, '2026-12-21'),
          opening('taken'),
        ],
        [history('taken', '2020-12-31', '2026-12-21')],
      ),
    ).toEqual([]);
  });

  it('keeps "never" for an ACP part with an old receipt and no issue', () => {
    expect(list([row('acp', 'PURCHASE_RECEIPT', 5, '2026-01-02')])).toEqual([
      expect.objectContaining({
        days_since_last_issue: null,
        last_issue_unknown: false,
        last_receipt_date: '2026-01-02',
      }),
    ]);
  });

  it('lists a part with months only as unknown, and keeps the dates of a part with both', () => {
    expect(
      list(
        [
          row('months', 'PURCHASE_RECEIPT', 5, '2026-01-02'),
          row('both', 'PURCHASE_RECEIPT', 5, '2026-01-02'),
        ],
        [history('both', '2020-12-31')],
        {},
        ['months', 'both'],
      ),
    ).toEqual([
      expect.objectContaining({
        sku: 'BOTH',
        days_since_last_issue: 2191,
        last_issue_unknown: false,
      }),
      expect.objectContaining({
        sku: 'MONTHS',
        days_since_last_issue: null,
        last_issue_unknown: true,
        last_receipt_date: '2026-01-02',
      }),
    ]);
  });

  it('draws the line at 90 days', () => {
    const rows = [opening('day90'), opening('day91')];
    expect(
      list(rows, [
        history('day90', '2026-10-02'),
        history('day91', '2026-10-01'),
      ]).map((entry) => [entry.sku, entry.days_since_last_issue]),
    ).toEqual([['DAY91', 91]]);
  });

  it('shows up to ten known parts before up to ten unknown ones, each by stock value', () => {
    const ids = (prefix: string) =>
      Array.from({ length: 12 }, (_, index) => `${prefix}${index}`);
    const values: Record<string, number | null> = {};
    ids('known').forEach((id, index) => (values[id] = index + 1));
    ids('unknown').forEach((id, index) => (values[id] = 1000 + index));
    values.known11 = null;

    const rows = list(
      [...ids('known'), ...ids('unknown')].map(opening),
      ids('known').map((id) => history(id, '2020-12-31')),
      values,
    );

    expect(rows).toHaveLength(20);
    expect(rows.slice(0, 10).map((entry) => entry.sku)).toEqual(
      [10, 9, 8, 7, 6, 5, 4, 3, 2, 1].map((index) => `KNOWN${index}`),
    );
    expect(rows[10]).toMatchObject({
      sku: 'UNKNOWN11',
      last_issue_unknown: true,
    });
  });

  it('puts parts without a stock value last', () => {
    expect(
      list(
        [opening('a'), opening('b')],
        [history('a', '2020-12-31'), history('b', '2020-12-31')],
        { a: null, b: 0 },
      ).map((entry) => entry.stock_value),
    ).toEqual(['0.00', null]);
  });
});
