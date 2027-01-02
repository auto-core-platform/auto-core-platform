import { describe, expect, it, vi } from 'vitest';
import { CustomerType, InvoiceStatus, Prisma } from '@prisma/client';
import { generateDunningNoticeNumber } from './dunning-notice-number.helpers.js';
import {
  ineligibleReason,
  planNotices,
  type NoticeEntry,
  type RequestedRow,
} from './dunning-notice.plan.js';
import { noticeRetainUntil } from './dunning-notice.retention.js';

const today = '2030-06-15';

const row = (over: Partial<RequestedRow> = {}): RequestedRow => ({
  id: 'inv',
  invoice_number: 'RE-1',
  customer_id: 'c',
  date_day: new Date('2030-04-01'),
  due_date: new Date('2030-04-15'),
  currency: 'EUR',
  customer: { type: CustomerType.COMPANY, dunning_block: null },
  dunning_state: null,
  status: InvoiceStatus.ISSUED,
  total_gross: 100,
  ...over,
});

const entry = (level: number): NoticeEntry => ({
  customerId: 'c',
  customerType: CustomerType.COMPANY,
  position: {
    invoiceId: 'inv',
    invoiceNumber: 'RE-1',
    invoiceDay: '2030-04-01',
    dueDay: '2030-04-15',
    daysOverdue: 61,
    level,
    outstanding: new Prisma.Decimal(100),
    fee: new Prisma.Decimal(40),
    feeAllowed: true,
    feeWithheld: false,
  },
});

const plan = (
  level: number,
  eligible: NoticeEntry[],
  existing: Array<{ level: number; holds_b2b_flat_fee: boolean }> = [],
) =>
  planNotices({
    requested: [{ invoiceId: 'inv', level }],
    eligible,
    rows: new Map([['inv', row()]]),
    existing: existing.map((p) => ({ invoice_id: 'inv', ...p })),
    today,
  });

describe('dunning approval rules', () => {
  it.each([
    ['a missing invoice', undefined, 'NOT_ELIGIBLE'],
    ['a paid invoice', row({ status: InvoiceStatus.PAID }), 'PAID'],
    [
      'a cancelled invoice',
      row({ status: InvoiceStatus.CANCELLED }),
      'NOT_ELIGIBLE',
    ],
    ['nothing outstanding', row({ total_gross: 0 }), 'PAID'],
    [
      'a blocked customer',
      row({
        customer: {
          type: CustomerType.COMPANY,
          dunning_block: { block_until: null },
        },
      }),
      'BLOCKED',
    ],
    [
      'a pending payment',
      row({ payments: [{ status: 'PENDING', amount: 10 }] }),
      'PAYMENT_PENDING',
    ],
    ['an open invoice the proposal no longer lists', row(), 'NOT_ELIGIBLE'],
  ])('names why %s is dropped', (_name, input, reason) => {
    expect(ineligibleReason(input, today)).toBe(reason);
  });

  it('keeps the fee of a first notice and drops it when another notice holds it', () => {
    expect(plan(1, [entry(1)]).entries[0].position.fee.toFixed(2)).toBe(
      '40.00',
    );
    const later = plan(2, [entry(2)], [{ level: 1, holds_b2b_flat_fee: true }]);
    expect(later.entries[0].position.fee.toFixed(2)).toBe('0.00');
  });

  it('refuses a second notice at the same level and a level that moved', () => {
    expect(
      plan(1, [entry(1)], [{ level: 1, holds_b2b_flat_fee: true }]).dropped,
    ).toMatchObject([{ reason: 'ALREADY_NOTICED' }]);
    expect(plan(1, [entry(2)]).dropped).toMatchObject([
      { reason: 'LEVEL_CHANGED', invoiceNumber: 'RE-1' },
    ]);
  });

  it('retains AT notices 7 and DE notices 8 years from the end of the year', () => {
    expect(noticeRetainUntil('2030-01-01', 'AT')).toBe('2037-12-31');
    expect(noticeRetainUntil('2030-12-31', 'DE')).toBe('2038-12-31');
  });

  it('numbers MA-{year}-NNNN from the counter of the notice day year', async () => {
    const upsert = vi.fn().mockResolvedValue({ current: 7 });
    const tx = {
      dunningNoticeSequence: { upsert },
    } as unknown as Prisma.TransactionClient;

    await expect(
      generateDunningNoticeNumber(tx, 't', '2031-01-01'),
    ).resolves.toBe('MA-2031-0007');
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenant_id_year: { tenant_id: 't', year: 2031 } },
      }),
    );
  });
});
