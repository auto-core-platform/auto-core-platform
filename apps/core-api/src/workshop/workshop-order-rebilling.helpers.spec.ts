import { CostBearer, InvoiceStatus, type Prisma } from '@prisma/client';
import type { DomainEventStoreService } from '../domain-event-store/domain-event-store.service.js';
import {
  isCreditedInvoiceRebilled,
  restoreReversedCreditInvoice,
} from './workshop-order-rebilling.helpers.js';

const day = (value: number) => new Date(`2026-01-${10 + value}T00:00:00.000Z`);

let nextId = 0;
type Billed = Parameters<typeof isCreditedInvoiceRebilled>[1][number] & {
  billing_round: number;
};

const invoice = (
  overrides: Partial<Billed>,
  lineIds: string[] = [],
): Billed => ({
  id: `invoice-${(nextId += 1)}`,
  cost_bearer: CostBearer.CUSTOMER,
  status: InvoiceStatus.ISSUED,
  createdAt: day(1),
  fully_credited_at: null,
  billing_round: 0,
  items: lineIds.map((id) => ({ workshop_task_line_item_id: id })),
  ...overrides,
});

const credited = invoice({ fully_credited_at: day(3) }, ['line-1']);
const rebilled = (other: Billed) =>
  isCreditedInvoiceRebilled(credited, [credited, other]);

describe('isCreditedInvoiceRebilled (AUT-2954)', () => {
  it('counts a later invoice of the same cost bearer, also a draft', () => {
    const later = invoice({ createdAt: day(4), status: InvoiceStatus.DRAFT });

    expect(rebilled(later)).toBe(true);
  });

  it('counts an older draft that was regenerated with the same line', () => {
    const regenerated = invoice({ createdAt: day(2) }, ['line-1', 'line-2']);

    expect(rebilled(regenerated)).toBe(true);
  });

  it.each([
    ['a supplementary invoice with other lines', invoice({}, ['line-2'])],
    [
      'an invoice of another cost bearer',
      invoice({ createdAt: day(4), cost_bearer: CostBearer.WARRANTY }),
    ],
    [
      'a cancelled invoice',
      invoice({ createdAt: day(4), status: InvoiceStatus.CANCELLED }),
    ],
    [
      'a replacement that was credited in full again',
      invoice({ createdAt: day(4), fully_credited_at: day(5) }, ['line-1']),
    ],
  ])('ignores %s', (_name, other) => {
    expect(rebilled(other)).toBe(false);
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
