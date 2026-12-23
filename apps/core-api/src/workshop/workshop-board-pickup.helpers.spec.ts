import { InvoiceStatus } from '@prisma/client';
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
        ? { status: InvoiceStatus.ISSUED, fully_credited_at: new Date() }
        : { status, fully_credited_at: null },
    );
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
