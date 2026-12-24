import { CostBearer, InvoiceStatus, type Prisma } from '@prisma/client';
import type { DomainEventStoreService } from '../domain-event-store/domain-event-store.service.js';
import {
  isCreditedInvoiceRebilled,
  restoreReversedCreditInvoice,
} from './workshop-order-rebilling.helpers.js';

const day = (value: number) => new Date(`2026-01-${10 + value}T00:00:00.000Z`);

const invoice = (
  overrides: Partial<
    Parameters<typeof isCreditedInvoiceRebilled>[1][number]
  > & {
    billing_round?: number;
  },
) => ({
  cost_bearer: CostBearer.CUSTOMER as CostBearer,
  status: InvoiceStatus.ISSUED as InvoiceStatus,
  createdAt: day(1),
  fully_credited_at: null as Date | null,
  billing_round: 0,
  ...overrides,
});

const credited = invoice({ fully_credited_at: day(3) });

describe('isCreditedInvoiceRebilled (AUT-2954)', () => {
  it('counts a later invoice of the same cost bearer, also a draft', () => {
    const later = invoice({ createdAt: day(4), status: InvoiceStatus.DRAFT });

    expect(isCreditedInvoiceRebilled(credited, [credited, later])).toBe(true);
  });

  it.each([
    ['a supplementary invoice from before the credit', { createdAt: day(2) }],
    [
      'an invoice of another cost bearer',
      { createdAt: day(4), cost_bearer: CostBearer.WARRANTY },
    ],
    [
      'a cancelled invoice',
      { createdAt: day(4), status: InvoiceStatus.CANCELLED },
    ],
  ])('ignores %s', (_name, other) => {
    expect(
      isCreditedInvoiceRebilled(credited, [credited, invoice(other)]),
    ).toBe(false);
  });
});

describe('restoreReversedCreditInvoice (AUT-2954)', () => {
  const run = async (invoices: ReturnType<typeof invoice>[]) => {
    const tx = {
      invoice: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findMany: jest.fn().mockResolvedValue(invoices),
        count: jest.fn().mockResolvedValue(0),
      },
      workshopOrder: {
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
    };
    await restoreReversedCreditInvoice(
      tx as unknown as Prisma.TransactionClient,
      {} as DomainEventStoreService,
      {
        tenantId: 'tenant-1',
        invoiceId: 'invoice-a',
        orderId: 'order-1',
        siteId: 'site-1',
      },
    );
    return tx.workshopOrder.updateMany;
  };

  it('returns the order to the round of the supplementary invoice', async () => {
    const update = await run([
      invoice({}),
      invoice({ createdAt: day(2), billing_round: 1 }),
    ]);

    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { billing_round: 1 } }),
    );
  });

  it('keeps the order open while another credited invoice is not billed again', async () => {
    const update = await run([
      invoice({}),
      invoice({ billing_round: 1, fully_credited_at: day(3) }),
    ]);

    expect(update).not.toHaveBeenCalled();
  });
});
