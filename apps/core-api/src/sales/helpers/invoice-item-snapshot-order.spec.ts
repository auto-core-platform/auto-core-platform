import { describe, expect, it } from 'vitest';
import { orderItemsBySnapshot } from './invoice-item-snapshot-order.js';

const invoice = (overrides: Record<string, unknown> = {}) => ({
  status: 'ISSUED' as const,
  snapshot: { items: [{ id: 'c' }, { id: 'a' }, { id: 'b' }] },
  items: [
    { id: 'a', position: 0 },
    { id: 'b', position: 0 },
    { id: 'c', position: 0 },
  ],
  ...overrides,
});

describe('orderItemsBySnapshot', () => {
  it('orders legacy position-0 lines of an issued invoice by the snapshot', () => {
    expect(orderItemsBySnapshot(invoice()).items.map((i) => i.id)).toEqual([
      'c',
      'a',
      'b',
    ]);
  });

  it('leaves drafts, positioned lines and snapshots that miss a line alone', () => {
    const draft = invoice({ status: 'DRAFT' });
    expect(orderItemsBySnapshot(draft)).toBe(draft);
    const positioned = invoice({
      items: [
        { id: 'a', position: 0 },
        { id: 'b', position: 1 },
        { id: 'c', position: 2 },
      ],
    });
    expect(orderItemsBySnapshot(positioned)).toBe(positioned);
    const partial = invoice({
      snapshot: { items: [{ id: 'c' }, { id: 'a' }] },
    });
    expect(orderItemsBySnapshot(partial)).toBe(partial);
    const none = invoice({ snapshot: null });
    expect(orderItemsBySnapshot(none)).toBe(none);
  });
});
