import { describe, expect, it } from 'vitest';
import { InvoiceStatus, InvoiceWriteOffReason } from '@prisma/client';
import {
  boardInvoiceState,
  boardPickupWhere,
  HANDOVER_TRACKING_SINCE,
} from './workshop-board-pickup.helpers.js';

describe('boardInvoiceState (AUT-3738)', () => {
  it.each([
    ['no invoice', [], 'NONE'],
    ['only a cancelled invoice', ['CANCELLED'], 'NONE'],
    ['a draft', ['DRAFT'], 'DRAFT'],
    ['a finalized invoice', ['FINALIZED'], 'OPEN'],
    ['an issued invoice', ['ISSUED'], 'OPEN'],
    ['a paid invoice', ['PAID', 'CANCELLED'], 'PAID'],
    ['a paid and an issued split invoice', ['PAID', 'ISSUED'], 'OPEN'],
    ['a paid and a draft split invoice', ['PAID', 'DRAFT'], 'DRAFT'],
    ['only a fully credited invoice', ['CREDITED'], 'NONE'],
    ['a credited invoice and a paid new one', ['CREDITED', 'PAID'], 'PAID'],
    ['a credited invoice and a new draft', ['CREDITED', 'DRAFT'], 'DRAFT'],
  ] as const)('reads %s', (_name, statuses, expected) => {
    // A fully credited invoice keeps the status ISSUED (AUT-4049).
    const invoices = statuses.map((status: InvoiceStatus | 'CREDITED') =>
      status === 'CREDITED'
        ? {
            status: InvoiceStatus.ISSUED,
            fully_credited_at: new Date(),
            total_gross: '120.00',
          }
        : { status, fully_credited_at: null, total_gross: '120.00' },
    );
    expect(boardInvoiceState(invoices)).toBe(expected);
  });
});

describe('boardInvoiceState with a write-off (AUT-4237)', () => {
  const invoice = (
    amount: string,
    status: InvoiceStatus = InvoiceStatus.ISSUED,
    reason: InvoiceWriteOffReason = InvoiceWriteOffReason.INSOLVENCY,
  ) => ({
    status,
    fully_credited_at: null,
    total_gross: '120.00',
    write_offs: [{ amount, reason, reversed_on: null }],
  });
  const paid = { status: InvoiceStatus.PAID, total_gross: '120.00' };
  const open = { status: InvoiceStatus.ISSUED, total_gross: '120.00' };

  it.each([
    ['fully written off', [invoice('120.00')], 'WRITTEN_OFF'],
    ['partly written off', [invoice('50.00')], 'OPEN'],
    ['written off beside a paid one', [paid, invoice('120.00')], 'WRITTEN_OFF'],
    ['written off beside an open one', [invoice('120.00'), open], 'OPEN'],
    [
      'cash discount only',
      [invoice('120.00', InvoiceStatus.PAID, InvoiceWriteOffReason.SKONTO)],
      'PAID',
    ],
  ])('reads %s', (_name, invoices, expected) => {
    expect(boardInvoiceState(invoices)).toBe(expected);
  });
});

describe('boardPickupWhere (AUT-3738)', () => {
  it('keeps done cars until handover; invoiced legacy orders count as collected', () => {
    expect(boardPickupWhere()).toEqual({
      vehicle_handed_over_at: null,
      OR: [
        { status: 'COMPLETED' },
        {
          status: 'INVOICED',
          invoices: {
            some: {
              snapshot: {
                path: ['snapshot_created_at'],
                gte: HANDOVER_TRACKING_SINCE.toISOString(),
              },
            },
          },
        },
      ],
    });
  });
});
