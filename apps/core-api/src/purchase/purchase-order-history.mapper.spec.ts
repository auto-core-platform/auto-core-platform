import { describe, expect, it } from 'vitest';
import {
  mapPurchaseOrderHistory,
  type PurchaseOrderAuditRow,
} from './purchase-order-history.mapper.js';

function row(over: Partial<PurchaseOrderAuditRow>): PurchaseOrderAuditRow {
  return {
    id: 'a1',
    entity_type: 'PurchaseOrderItem',
    entity_id: 'line-1',
    action: 'UPDATE',
    actor_user_id: 'u1',
    actor_type: 'USER',
    occurred_at: new Date('2026-12-06T08:00:00.000Z'),
    before: null,
    after: null,
    diff: null,
    ...over,
  };
}

const labels = new Map([['line-1', 'OF-1 · Ölfilter']]);

describe('mapPurchaseOrderHistory', () => {
  it('returns no events for no audit rows (empty state)', () => {
    expect(mapPurchaseOrderHistory([], labels)).toEqual([]);
  });

  it('maps order creation and sending with actor and time', () => {
    const events = mapPurchaseOrderHistory(
      [
        row({ id: 'c', entity_type: 'PurchaseOrder', action: 'CREATE' }),
        row({
          id: 's',
          entity_type: 'PurchaseOrder',
          diff: { status: { before: 'DRAFT', after: 'SENT' } },
        }),
      ],
      labels,
      new Map([['u1', 'Lea Lead']]),
    );
    expect(events.map((e) => e.type)).toEqual(['ORDER_CREATED', 'ORDER_SENT']);
    expect(events[1]).toMatchObject({
      actor: { name: 'Lea Lead', isSystem: false },
      occurredAt: '2026-12-06T08:00:00.000Z',
    });
  });

  it('does not count the return to sent after a full reversal as a second send', () => {
    const events = mapPurchaseOrderHistory(
      [
        row({
          entity_type: 'PurchaseOrder',
          diff: { status: { before: 'PARTIAL', after: 'SENT' } },
        }),
      ],
      labels,
    );
    expect(events).toEqual([]);
  });

  it('ignores automatic status changes such as partial and completed', () => {
    const events = mapPurchaseOrderHistory(
      [
        row({
          entity_type: 'PurchaseOrder',
          diff: { status: { before: 'SENT', after: 'PARTIAL' } },
        }),
      ],
      labels,
    );
    expect(events).toEqual([]);
  });

  it('maps quantity and unit cost changes with old and new value in one save', () => {
    const events = mapPurchaseOrderHistory(
      [
        row({
          diff: {
            quantity: { before: '8.000', after: '53.000' },
            unit_cost: { before: '4.50', after: '4.80' },
          },
        }),
      ],
      labels,
    );
    expect(events).toMatchObject([
      {
        type: 'QUANTITY_CHANGED',
        from: '8',
        to: '53',
        itemLabel: 'OF-1 · Ölfilter',
      },
      { type: 'PRICE_CHANGED', from: '4.5', to: '4.8' },
    ]);
  });

  it('maps a delivery priced unlike the order line (AUT-3291)', () => {
    const events = mapPurchaseOrderHistory(
      [
        row({
          diff: { delivery_unit_cost: { before: 10, after: 12.5 } },
        }),
      ],
      labels,
    );
    expect(events).toMatchObject([
      { type: 'DELIVERY_PRICE_CHANGED', from: '10', to: '12.5' },
    ]);
  });

  it('maps a goods receipt to the received quantity and a reversal to a negative one', () => {
    const events = mapPurchaseOrderHistory(
      [
        row({
          id: 'r1',
          diff: { quantity_received: { before: '0.000', after: '5.000' } },
        }),
        row({
          id: 'r2',
          diff: { quantity_received: { before: '5.000', after: '3.000' } },
        }),
      ],
      labels,
    );
    expect(events).toMatchObject([
      { type: 'GOODS_RECEIVED', to: '5' },
      { type: 'GOODS_RECEIPT_REVERSED', to: '-2' },
    ]);
  });

  it('maps added and removed lines from the audit snapshots', () => {
    const events = mapPurchaseOrderHistory(
      [
        row({
          id: 'add',
          action: 'CREATE',
          after: { quantity: '8.000', unit_cost: '4.50' },
        }),
        row({
          id: 'del',
          action: 'DELETE',
          before: { quantity: '8.000', unit_cost: '4.50' },
        }),
      ],
      labels,
    );
    expect(events).toMatchObject([
      { type: 'ITEM_ADDED', from: '4.5', to: '8' },
      { type: 'ITEM_REMOVED', from: '4.5', to: '8' },
    ]);
  });

  it('shows no name for a known user id the tenant cannot resolve (the row stores none)', () => {
    const [event] = mapPurchaseOrderHistory(
      [row({ diff: { quantity: { before: '1', after: '2' } } })],
      labels,
    );
    expect(event.actor).toEqual({
      userId: 'u1',
      name: null,
      isSystem: false,
    });
  });

  it('skips unchanged numeric values and marks system writes', () => {
    const events = mapPurchaseOrderHistory(
      [
        row({ diff: { quantity: { before: '8.000', after: '8' } } }),
        row({
          id: 'job',
          actor_user_id: null,
          actor_type: 'SYSTEM',
          diff: { quantity: { before: '1', after: '2' } },
        }),
      ],
      labels,
    );
    expect(events).toHaveLength(1);
    expect(events[0].actor).toEqual({
      userId: null,
      name: null,
      isSystem: true,
    });
  });

  it('maps a cancellation with its reason and user (AUT-2575)', () => {
    const events = mapPurchaseOrderHistory(
      [
        row({
          id: 'x',
          entity_type: 'PurchaseOrder',
          diff: {
            status: { before: 'SENT', after: 'CANCELLED' },
            cancel_reason: { before: null, after: 'Lieferant liefert nicht' },
          },
        }),
      ],
      labels,
      new Map([['u1', 'lead@example.test']]),
    );
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      type: 'ORDER_CANCELLED',
      reason: 'Lieferant liefert nicht',
      actor: { name: 'lead@example.test' },
    });
  });

  it('flags line changes made after the order was sent, not before (AUT-2575)', () => {
    const sentAt = new Date('2026-12-06T09:00:00.000Z');
    const change = {
      diff: { quantity: { before: '10', after: '12' } },
    };
    const events = mapPurchaseOrderHistory(
      [
        row({
          id: 'before',
          occurred_at: new Date('2026-12-06T08:00:00.000Z'),
          ...change,
        }),
        row({
          id: 'after',
          occurred_at: new Date('2026-12-06T10:00:00.000Z'),
          ...change,
        }),
      ],
      labels,
      new Map(),
      sentAt,
    );
    expect(events.map((e) => e.afterSent)).toEqual([false, true]);
  });

  it('never flags events when the order was not sent', () => {
    const events = mapPurchaseOrderHistory(
      [row({ diff: { quantity: { before: '10', after: '12' } } })],
      labels,
    );
    expect(events[0]?.afterSent).toBe(false);
  });

  it('gives the reversed quantity the reason of the same request (AUT-3287)', () => {
    const events = mapPurchaseOrderHistory(
      [
        row({
          id: 'line',
          request_id: 'req-1',
          diff: { quantity_received: { before: '4', after: '0' } },
        }),
        row({
          id: 'order',
          entity_type: 'PurchaseOrder',
          request_id: 'req-1',
          diff: {
            receipt_reversal_reason: { before: null, after: 'Falsche Menge' },
          },
        }),
      ],
      labels,
    );

    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      type: 'GOODS_RECEIPT_REVERSED',
      to: '-4',
      reason: 'Falsche Menge',
    });
  });

  it('maps each corrected receipt field to its own entry', () => {
    const events = mapPurchaseOrderHistory(
      [
        row({
          entity_type: 'PurchaseOrder',
          diff: {
            receipt_delivery_note_number: { before: 'LS-1', after: 'LS-2' },
            receipt_note: { before: null, after: 'Karton' },
          },
        }),
      ],
      labels,
    );

    expect(events.map((e) => [e.type, e.from, e.to])).toEqual([
      ['RECEIPT_DELIVERY_NOTE_CORRECTED', 'LS-1', 'LS-2'],
      ['RECEIPT_NOTE_CORRECTED', null, 'Karton'],
    ]);
  });
});

describe('mapPurchaseOrderHistory supplier contact (AUT-3294)', () => {
  it.each([
    ['PURCHASE_ORDER_RESENT', 'ORDER_RESENT'],
    ['PURCHASE_ORDER_CHANGE_SENT', 'CHANGE_SENT'],
    ['PURCHASE_ORDER_CANCEL_SENT', 'CANCELLATION_SENT'],
    ['PURCHASE_ORDER_PHONE_INFORMED', 'SUPPLIER_INFORMED_BY_PHONE'],
  ])('shows %s as %s with its date', (event, type) => {
    const events = mapPurchaseOrderHistory(
      [row({ entity_type: 'PurchaseOrder', after: { event } })],
      labels,
    );
    expect(events).toEqual([
      expect.objectContaining({
        type,
        occurredAt: '2026-12-06T08:00:00.000Z',
      }),
    ]);
  });

  it('does not list the first e-mail a second time', () => {
    expect(
      mapPurchaseOrderHistory(
        [
          row({
            entity_type: 'PurchaseOrder',
            after: { event: 'PURCHASE_ORDER_EMAILED' },
          }),
        ],
        labels,
      ),
    ).toEqual([]);
  });
});
