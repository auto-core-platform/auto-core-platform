import { describe, expect, it } from 'vitest';
import type { NotExportedItem } from './not-exported-kinds.js';
import {
  buildNotExportedRows,
  withoutExported,
} from './not-exported-summary.js';

function item(part: Partial<NotExportedItem>): NotExportedItem {
  return {
    id: 'i1',
    kind: 'PARTS_ISSUE',
    date: '2026-03-10',
    siteId: 's1',
    reference: 'BRK',
    party: null,
    quantity: '-1',
    amount: '-20.00',
    discount: null,
    href: '/inventory',
    ...part,
  };
}

describe('buildNotExportedRows', () => {
  it('groups per month and kind with number, total and the items without cost', () => {
    const rows = buildNotExportedRows(
      [
        item({ id: 'a', date: '2026-04-01' }),
        item({ id: 'b', amount: '-5.50' }),
        item({ id: 'c', amount: null }),
        item({ id: 'd', kind: 'STOCK_CORRECTION_NO_COST', amount: null }),
      ],
      [
        {
          month: '2026-03',
          kind: 'PARTS_ISSUE',
          markedByName: 'Ada',
          markedAt: '2026-04-02T08:00:00.000Z',
        },
      ],
    );

    expect(rows).toEqual([
      {
        month: '2026-03',
        kind: 'STOCK_CORRECTION_NO_COST',
        count: 1,
        total: null,
        withoutCostCount: 1,
        mark: null,
      },
      {
        month: '2026-03',
        kind: 'PARTS_ISSUE',
        count: 2,
        total: '-5.50',
        withoutCostCount: 1,
        mark: { markedByName: 'Ada', markedAt: '2026-04-02T08:00:00.000Z' },
      },
      expect.objectContaining({ month: '2026-04', mark: null }),
    ]);
  });

  it('drops every exported record', () => {
    expect(
      withoutExported(
        [item({ id: 'a' }), item({ id: 'b' })],
        new Set(['a']),
      ).map((entry) => entry.id),
    ).toEqual(['b']);
  });
});
