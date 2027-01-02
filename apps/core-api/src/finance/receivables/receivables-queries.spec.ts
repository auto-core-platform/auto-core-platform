import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import {
  aggregateByCustomer,
  listableBalances,
  summarizeBuckets,
} from './receivables-queries.js';
import type { OpenBalance } from './receivables-items.js';

const dec = (value: string) => new Prisma.Decimal(value);

function item(
  id: string,
  signedBalance: string,
  over: Partial<OpenBalance> = {},
): OpenBalance {
  const signed = dec(signedBalance);
  return {
    id,
    status: 'ISSUED',
    dueDay: '2026-12-01',
    currency: 'EUR',
    customerId: 'customer-1',
    invoiceNumber: null,
    gross: dec('100.00'),
    credited: dec('0.00'),
    paid: dec('0.00'),
    pending: dec('0.00'),
    outstanding: Prisma.Decimal.max(0, signed),
    signedBalance: signed,
    daysOverdue: 5,
    bucket: 'DAYS_1_30',
    ...over,
  };
}

describe('credit rows are never open items (AUT-2660)', () => {
  const items = [
    item('open', '70.00'),
    item('credit', '-82.00'),
    item('credit-chf', '-5.00', { currency: 'CHF' }),
  ];

  it('keeps credit rows out of the bucket count and the open sum, and sums them apart', () => {
    const summary = summarizeBuckets(items);
    const open = summary.buckets.reduce(
      (acc, bucket) => acc + bucket.invoiceCount,
      0,
    );
    const outstanding = summary.buckets.reduce(
      (acc, bucket) => acc.plus(bucket.outstanding),
      dec('0'),
    );
    expect(open).toBe(1);
    expect(outstanding.toFixed(2)).toBe('70.00');
    expect(summary.creditTotal.toFixed(2)).toBe('82.00');
    expect(summary.creditInvoiceCount).toBe(1);
    // A non-EUR credit row is not summed but still counted apart.
    expect(summary.nonEurInvoiceCount).toBe(1);
  });

  it('leaves a customer with credit rows only out of the open aggregate', () => {
    expect(
      aggregateByCustomer([item('credit', '-82.00')], '2026-12-06'),
    ).toEqual([]);
    const [aggregate] = aggregateByCustomer(items, '2026-12-06');
    expect(aggregate?.invoiceCount).toBe(1);
    expect(aggregate?.openTotal.toFixed(2)).toBe('70.00');
  });
});

describe('listableBalances (AUT-2660)', () => {
  const items = [item('open', '70.00'), item('credit', '-82.00')];

  it('keeps credit rows out of the default list and the hit count', () => {
    expect(listableBalances(items, undefined).map((i) => i.id)).toEqual([
      'open',
    ]);
  });

  it('lists them under the credit filter', () => {
    expect(listableBalances(items, true).map((i) => i.id)).toEqual([
      'open',
      'credit',
    ]);
  });
});
