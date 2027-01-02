import { describe, expect, it, vi } from 'vitest';
import {
  diffDraftLines,
  executeRegenerateDraftInvoice,
  withDraftDiscount,
} from './invoice-draft-staleness.helpers.js';

const item = (id: string | null, description: string, unit = 100) => ({
  workshop_task_line_item_id: id,
  description,
  quantity: 1,
  unit_price: unit,
  tax_rate: 20,
  is_shop_supplies: false,
});

const line = (id: string, description: string, unit = 100) => ({
  id,
  description,
  quantity: 1,
  unit_price: unit,
  tax_rate: 20,
});

describe('diffDraftLines', () => {
  it('reports no change when draft and order lines match', () => {
    expect(diffDraftLines([item('a', 'Labor')], [line('a', 'Labor')])).toEqual({
      added: [],
      removed: [],
      changed: [],
    });
  });

  it('reports added, removed and changed lines', () => {
    const changes = diffDraftLines(
      [item('a', 'Labor'), item('b', 'Old part')],
      [line('a', 'Labor', 120), line('c', 'Loaner car', 50)],
    );
    expect(changes).toEqual({
      added: ['Loaner car'],
      removed: ['Old part'],
      changed: ['Labor'],
    });
  });
});

describe('diffDraftLines free mark (AUT-4775)', () => {
  const changed = (draft: object, order: object) =>
    diffDraftLines(
      [{ ...item('a', 'Part', 0), ...draft }],
      [{ ...line('a', 'Part', 0), ...order }],
    ).changed;

  it('is stale when only the mark was set or removed', () => {
    expect(changed({}, { free_of_charge: true })).toEqual(['Part']);
    expect(changed({ is_free_of_charge: true }, {})).toEqual(['Part']);
  });

  it('still matches a draft that already holds the mark', () => {
    expect(
      changed({ is_free_of_charge: true }, { free_of_charge: true }),
    ).toEqual([]);
  });
});

describe('diffDraftLines line discount (AUT-4354)', () => {
  const discount = (value: number) => ({
    line_discount_type: 'PERCENTAGE' as const,
    line_discount_value: value,
  });
  const changed = (draft: object, order: object) =>
    diffDraftLines(
      [{ ...item('a', 'Part'), ...draft }],
      [{ ...line('a', 'Part'), ...order }],
    ).changed;

  it('keeps a discount set on the draft when the order line has none (AUT-4046)', () => {
    expect(changed(discount(10), {})).toEqual([]);
  });

  it('is stale when the order line has another discount', () => {
    expect(changed({}, discount(10))).toEqual(['Part']);
    expect(changed(discount(5), discount(10))).toEqual(['Part']);
  });

  const overridden = (value: number | null, order: number) => ({
    line_discount_type: value === null ? null : ('PERCENTAGE' as const),
    line_discount_value: value,
    discount_overridden: true,
    order_discount_type: 'PERCENTAGE' as const,
    order_discount_value: order,
  });

  it.each([15, null])(
    'can be issued after the discount was changed to %s at checkout',
    (value) => {
      expect(changed(overridden(value, 10), discount(10))).toEqual([]);
    },
  );

  it('is stale when the order discount changes after the draft was edited', () => {
    expect(changed(overridden(15, 10), discount(20))).toEqual(['Part']);
  });

  it('is stale when the discount was removed on the order line', () => {
    expect(changed(discount(10), discount(0))).toEqual(['Part']);
    expect(changed({}, discount(0))).toEqual([]);
  });
});

describe('withDraftDiscount (AUT-4354)', () => {
  const orderLine = {
    ...line('a', 'Part'),
    line_discount_type: 'PERCENTAGE' as const,
    line_discount_value: 10,
    price_source: 'GROUP_RULE' as const,
  };
  const previous = (value: number | null) => ({
    ...item('a', 'Part'),
    line_discount_type: value === null ? null : ('PERCENTAGE' as const),
    line_discount_value: value,
    discount_overridden: true,
    order_discount_type: 'PERCENTAGE' as const,
    order_discount_value: 10,
  });

  it.each([15, null])('keeps the checkout entry %s on regenerate', (value) => {
    expect(withDraftDiscount(orderLine, previous(value))).toMatchObject({
      line_discount_value: value,
      discount_overridden: true,
      order_discount_value: 10,
      price_source: 'MANUAL',
    });
  });

  // A removed discount is 0 % on the workshop line and none on the draft.
  it.each([
    ['was removed before the draft was made', null],
    ['was removed after the draft was edited', 10],
  ])(
    'keeps the checkout entry when the order discount %s',
    (_case, recorded) => {
      const removed = { ...orderLine, line_discount_value: 0 };
      const draft = {
        ...previous(5),
        order_discount_type: recorded ? ('PERCENTAGE' as const) : null,
        order_discount_value: recorded,
      };

      const regenerated = withDraftDiscount(removed, draft);

      expect(regenerated).toMatchObject({
        line_discount_value: 5,
        discount_overridden: true,
        order_discount_type: null,
      });
      // The regenerated draft can be issued: it no longer counts as changed.
      const stored = {
        ...item('a', 'Part'),
        line_discount_type: 'PERCENTAGE' as const,
        line_discount_value: 5,
        discount_overridden: true,
        order_discount_type: regenerated.order_discount_type,
        order_discount_value: regenerated.order_discount_value,
      };
      expect(diffDraftLines([stored], [removed]).changed).toEqual([]);
    },
  );

  it('takes the removal over a discount nobody changed on the draft', () => {
    const removed = { ...orderLine, line_discount_value: 0 };
    const untouched = { ...previous(10), discount_overridden: false };
    expect(withDraftDiscount(removed, untouched)).toBe(removed);
  });

  it('takes the order discount once it changed on the order', () => {
    const changed = { ...orderLine, line_discount_value: 20 };
    expect(withDraftDiscount(changed, previous(15))).toBe(changed);
  });
});

describe('executeRegenerateDraftInvoice estimate gate (AUT-3894)', () => {
  it('refuses a never approved estimate without limit cover or a recorded reason', async () => {
    const find = (value: unknown) =>
      vi.fn<() => Promise<unknown>>().mockResolvedValue(value);
    const tx = {
      $queryRaw: find([{ id: 'inv-1' }]),
      invoice: {
        findFirst: find({
          id: 'inv-1',
          status: 'DRAFT',
          site_id: 'site-1',
          workshop_order_id: 'order-1',
          items: [],
        }),
      },
      workshopOrder: {
        findFirst: find({
          id: 'order-1',
          status: 'COMPLETED',
          customer_id: 'customer-1',
          site_id: 'site-1',
          tasks: [],
        }),
      },
      workshopEstimate: {
        findFirst: find({
          estimate_number: 'KV-2026-0004',
          site_id: 'site-1',
          versions: [{ status: 'DRAFT', sent_at: null }],
        }),
      },
      auditLog: { findFirst: find(null) },
      invoiceItem: { deleteMany: vi.fn() },
    };

    await expect(
      executeRegenerateDraftInvoice(tx as any, {
        tenantId: 'tenant-1',
        invoiceId: 'inv-1',
        authorizedSiteIds: ['site-1'],
      }),
    ).rejects.toMatchObject({
      response: { code: 'WORKSHOP_ESTIMATE_NOT_APPROVED' },
    });
    expect(tx.invoiceItem.deleteMany).not.toHaveBeenCalled();
  });
});
