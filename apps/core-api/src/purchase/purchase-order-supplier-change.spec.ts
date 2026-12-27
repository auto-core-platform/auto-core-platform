import { describe, expect, it } from '@jest/globals';
import { PurchaseOrderStatus } from '@prisma/client';
import {
  canInformSupplier,
  deriveSupplierChanges,
  SUPPLIER_SETTLED_EVENT,
  supplierOutdatedData,
} from './purchase-order-supplier-change.js';

const sentAt = new Date('2026-03-01T10:00:00Z');
const informedAt = new Date('2026-03-02T10:00:00Z');

const at = (second: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, second));
const update = (id: string, diff: object, second = 0) => ({
  entity_id: id,
  action: 'UPDATE',
  before: null,
  diff,
  occurred_at: at(second),
});
const settled = (itemIds: string[], second: number) => ({
  entity_id: 'order',
  action: 'UPDATE',
  before: null,
  after: { event: SUPPLIER_SETTLED_EVENT, itemIds },
  diff: null,
  occurred_at: at(second),
});
const line = (id: string, quantity: number) => ({
  id,
  quantity,
  unit_cost: 4,
});

describe('supplierOutdatedData (AUT-3294)', () => {
  it('leaves drafts and orders booked without an order alone', () => {
    expect(supplierOutdatedData({ sent_at: null })).toEqual({});
    expect(
      supplierOutdatedData({ sent_at: sentAt, without_order: true }),
    ).toEqual({});
  });

  it('takes what the supplier last got as the baseline', () => {
    expect(supplierOutdatedData({ sent_at: sentAt })).toEqual({
      supplier_change_pending: true,
      supplier_change_since: sentAt,
    });
    expect(
      supplierOutdatedData({
        sent_at: sentAt,
        supplier_informed_at: informedAt,
      }),
    ).toMatchObject({ supplier_change_since: informedAt });
  });

  it('keeps the baseline while a change is still unreported', () => {
    expect(
      supplierOutdatedData({
        sent_at: sentAt,
        supplier_change_pending: true,
      }),
    ).toEqual({ supplier_change_pending: true });
  });
});

describe('canInformSupplier (AUT-3294)', () => {
  it.each([
    [PurchaseOrderStatus.DRAFT, true, false],
    [PurchaseOrderStatus.SENT, false, true],
    [PurchaseOrderStatus.PARTIAL, false, true],
    [PurchaseOrderStatus.COMPLETED, false, false],
    [PurchaseOrderStatus.COMPLETED, true, true],
    [PurchaseOrderStatus.CANCELLED, false, false],
    [PurchaseOrderStatus.CANCELLED, true, true],
  ])('%s with pending=%s is %s', (status, pending, expected) => {
    expect(
      canInformSupplier({ status, supplier_change_pending: pending }),
    ).toBe(expected);
  });
});

describe('deriveSupplierChanges (AUT-3294)', () => {
  it('names the value the supplier knows, not the intermediate ones', () => {
    const { marks } = deriveSupplierChanges(
      [
        update('a', { quantity: { before: '55', after: '20' } }),
        update('a', { quantity: { before: '20', after: '10' } }),
      ],
      [line('a', 10)],
    );
    expect(marks.get('a')).toEqual({ kind: 'changed', quantityFrom: '55' });
  });

  it('marks nothing when the line is back to what the supplier has', () => {
    const { marks } = deriveSupplierChanges(
      [
        update('a', { quantity: { before: '55', after: '10' } }),
        update('a', { quantity: { before: '10', after: '55' } }),
      ],
      [line('a', 55)],
    );
    expect(marks.size).toBe(0);
  });

  it('ignores an accepted over-delivery', () => {
    const { marks } = deriveSupplierChanges(
      [
        update('a', {
          quantity: { before: '5', after: '7' },
          quantity_over_accepted: { before: '0', after: '2' },
        }),
      ],
      [line('a', 7)],
    );
    expect(marks.size).toBe(0);
  });

  it('forgets a line that was added and removed again', () => {
    const removedRow = {
      entity_id: 'x',
      action: 'DELETE',
      before: { catalog_item_id: 'c1' },
      diff: null,
      occurred_at: at(0),
    };
    expect(
      deriveSupplierChanges(
        [{ ...removedRow, action: 'CREATE', before: null }, removedRow],
        [],
      ).removed,
    ).toEqual([]);
    expect(deriveSupplierChanges([removedRow], []).removed).toEqual([
      { catalog_item_id: 'c1' },
    ]);
  });

  it('marks a price the supplier did not have yet', () => {
    const { marks } = deriveSupplierChanges(
      [update('a', { unit_cost: { before: null, after: '5' } })],
      [{ id: 'a', quantity: 1, unit_cost: 5 }],
    );
    expect(marks.get('a')).toEqual({ kind: 'changed', unitCostFrom: null });
  });

  it('leaves a line alone whose units moved to a replacement', () => {
    const { marks } = deriveSupplierChanges(
      [
        update('a', {
          quantity: { before: '10', after: '0' },
          quantity_replaced: { before: '0', after: '10' },
        }),
      ],
      [{ id: 'a', quantity: 0, quantity_replaced: 10, unit_cost: 4 }],
    );
    expect(marks.size).toBe(0);
  });

  it('compares an earlier change with the ordered quantity of a partly replaced line', () => {
    const { marks } = deriveSupplierChanges(
      [update('a', { quantity: { before: '55', after: '10' } })],
      [{ id: 'a', quantity: 7, quantity_replaced: 3, unit_cost: 4 }],
    );
    expect(marks.get('a')).toEqual({ kind: 'changed', quantityFrom: '55' });
  });

  it('forgets what was settled, and still names a later change', () => {
    const removedRow = {
      entity_id: 'x',
      action: 'DELETE',
      before: { catalog_item_id: 'c1' },
      diff: null,
      occurred_at: at(1),
    };
    const rows = [
      removedRow,
      update('a', { quantity: { before: '5', after: '2' } }, 1),
      settled(['x', 'a'], 2),
    ];
    const none = deriveSupplierChanges(rows, [line('a', 2)]);
    expect(none.removed).toEqual([]);
    expect(none.marks.size).toBe(0);

    const later = deriveSupplierChanges(
      [...rows, update('a', { quantity: { before: '2', after: '1' } }, 3)],
      [line('a', 1)],
    );
    expect(later.marks.get('a')).toEqual({
      kind: 'changed',
      quantityFrom: '2',
    });
  });
});
