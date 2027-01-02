import { describe, expect, it } from 'vitest';
import { Prisma, PurchaseOrderStatus } from '@prisma/client';
import {
  daysWaiting,
  isEverythingThere,
  lineProgress,
  planShortages,
  type CounterLine,
  type CounterPick,
  type CounterSupplierLine,
  toEmailState,
} from './counter-parts.helpers.js';

const amount = (value: number) => new Prisma.Decimal(value);

function supplier(
  quantity: number,
  received: number,
  overrides: Partial<CounterSupplierLine> = {},
): CounterSupplierLine {
  return {
    catalog_item_id: 'item-1',
    quantity: amount(quantity),
    quantity_received: amount(received),
    sales_cancel_decision: null,
    purchase_order: { status: PurchaseOrderStatus.SENT },
    ...overrides,
  };
}

function pick(quantity: number, consumed = 0): CounterPick {
  return {
    quantity: amount(quantity),
    released_quantity: amount(0),
    consumed_quantity: amount(consumed),
    createdAt: new Date(Date.now() - 1000),
    pick_location: { code: 'KOM', name: 'Kommissionierung' },
  };
}

function line(
  id: string,
  quantity: number,
  overrides: Partial<CounterLine> = {},
): CounterLine {
  return {
    id,
    catalog_item_id: 'item-1',
    quantity: amount(quantity),
    picks: [],
    purchase_order_items: [],
    ...overrides,
  };
}

const free = (quantity: number) => new Map([['item-1', amount(quantity)]]);
const short = (lines: CounterLine[], stock: number) =>
  [...planShortages(lines, free(stock))].map(([id, qty]) => [id, Number(qty)]);

describe('counter part helpers (AUT-4512)', () => {
  it('WHEN two lines share free stock THEN the older line gets it first', () => {
    expect(short([line('a', 2), line('b', 2)], 3)).toEqual([['b', 1]]);
  });

  it('WHEN the order already reserves the part THEN it is not bought again (AUT-3363)', () => {
    const held = line('a', 2, { reservations: [{ quantity: amount(2) }] });
    expect(short([held], 0)).toEqual([]);
  });

  it('WHEN a part is already on order or set aside THEN it is not bought again', () => {
    const onOrder = line('a', 2, { purchase_order_items: [supplier(2, 0)] });
    const picked = line('b', 1, { picks: [pick(1)] });
    expect(short([onOrder, picked], 0)).toEqual([]);
  });

  it('WHEN the supplier order was cancelled or dropped THEN the line is short again', () => {
    const cancelled = supplier(1, 0, {
      purchase_order: { status: PurchaseOrderStatus.CANCELLED },
    });
    const dropped = supplier(1, 0, { sales_cancel_decision: 'KEEP_STOCK' });
    expect(
      short([line('a', 1, { purchase_order_items: [cancelled, dropped] })], 0),
    ).toEqual([['a', 1]]);
  });

  it('WHEN the line got another article THEN the supplier line of the old one no longer counts', () => {
    const swapped = supplier(1, 0, { catalog_item_id: 'item-old' });
    expect(
      short([line('a', 1, { purchase_order_items: [swapped] })], 0),
    ).toEqual([['a', 1]]);
  });

  it('WHEN only part has arrived THEN the line stays ordered and names what is missing', () => {
    const progress = lineProgress(
      line('a', 3, {
        picks: [pick(1)],
        purchase_order_items: [supplier(3, 1)],
      }),
    );
    expect(progress.state).toBe('ORDERED');
    expect(Number(progress.missing)).toBe(2);
    expect(progress.storagePlace).toBe('KOM · Kommissionierung');
  });

  it('WHEN the supplier order has not been sent THEN the line is prepared, not ordered, and not bought again (AUT-4741)', () => {
    const draft = { status: PurchaseOrderStatus.DRAFT, sent_at: null };
    const prepared = line('a', 2, {
      purchase_order_items: [supplier(2, 0, { purchase_order: draft })],
    });
    expect(lineProgress(prepared).state).toBe('PREPARED');
    expect(short([prepared], 0)).toEqual([]);
    const sent = line('b', 2, {
      purchase_order_items: [
        supplier(2, 0, { purchase_order: { ...draft, sent_at: new Date() } }),
      ],
    });
    expect(lineProgress(sent).state).toBe('ORDERED');
    const mixed = line('c', 3, {
      purchase_order_items: [
        supplier(1, 0),
        supplier(2, 0, { purchase_order: draft }),
      ],
    });
    expect(lineProgress(mixed).state).toBe('PREPARED');
  });

  it('WHEN the pick was consumed by the invoice THEN the line is collected', () => {
    const progress = lineProgress(
      line('a', 1, {
        picks: [pick(1, 1)],
        purchase_order_items: [supplier(1, 1)],
      }),
    );
    expect(progress.state).toBe('COLLECTED');
  });

  it('WHEN another article line still lacks stock THEN not everything is there', () => {
    const arrived = line('a', 1, {
      picks: [pick(1)],
      purchase_order_items: [supplier(1, 1)],
    });
    expect(isEverythingThere([arrived, line('b', 1)], free(0))).toBe(false);
    expect(isEverythingThere([arrived, line('b', 1)], free(1))).toBe(true);
    expect(isEverythingThere([line('b', 1)], free(1))).toBe(false);
  });

  it('WHEN parts wait less than a full day THEN zero days are counted', () => {
    const now = new Date();
    expect(daysWaiting(new Date(now.getTime() - 3_600_000), now)).toBe(0);
    expect(daysWaiting(new Date(now.getTime() - 15 * 86_400_000), now)).toBe(
      15,
    );
  });
});

describe('toEmailState (AUT-4512)', () => {
  const createdAt = new Date();

  it.each(['PENDING', 'SENDING', 'ACCEPTED'] as const)(
    'WHEN the e-mail is %s THEN it reads as sent',
    (status) => {
      expect(toEmailState({ status, createdAt })).toEqual({
        emailSentAt: createdAt,
        emailFailed: false,
      });
    },
  );

  it.each(['FAILED', 'SUPPRESSED'] as const)(
    'WHEN the e-mail is %s THEN it reads as failed, not as sent',
    (status) => {
      expect(toEmailState({ status, createdAt })).toEqual({
        emailSentAt: null,
        emailFailed: true,
      });
    },
  );
});
