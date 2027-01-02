import { describe, expect, it, vi } from 'vitest';
import { CostBearer, InvoiceStatus, Prisma } from '@prisma/client';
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
  const run = async (
    invoices: ReturnType<typeof invoice>[],
    lineIds: string[] = [],
    { splitInvoicing = false, internalLineIds = [] as string[] } = {},
  ) => {
    const line = (id: string) => ({
      id,
      description: id,
      quantity: new Prisma.Decimal(1),
      unit_price: new Prisma.Decimal(10),
      gross_unit_price: null,
      cost_bearer: internalLineIds.includes(id) ? CostBearer.INTERNAL : null,
      customer_share_pct: null,
      part_execution_status: null,
    });
    const tx = {
      financeSettings: {
        findFirst: vi
          .fn()
          .mockResolvedValue({ split_invoicing_enabled: splitInvoicing }),
      },
      workshopTask: {
        findMany: vi
          .fn()
          .mockResolvedValue([
            { cost_bearer: null, line_items: lineIds.map(line) },
          ]),
      },
      invoice: {
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        findMany: vi.fn().mockResolvedValue(invoices),
        count: vi.fn().mockResolvedValue(0),
      },
      workshopOrder: {
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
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

  it('keeps the raised round while a line is on no invoice', async () => {
    const update = await run([invoice({}, ['line-1'])], ['line-1', 'line-new']);

    expect(update).not.toHaveBeenCalled();
  });

  it.each([
    ['restores', true, 1],
    ['keeps open', false, 0],
  ])(
    '%s the order with an internal line on no invoice (split invoicing %s)',
    async (_outcome, splitInvoicing, updates) => {
      const update = await run(
        [invoice({}, ['line-1'])],
        ['line-1', 'line-internal'],
        { splitInvoicing, internalLineIds: ['line-internal'] },
      );

      expect(update.mock.calls.length > 0).toBe(updates > 0);
    },
  );

  it('keeps the order open while another credited invoice is not billed again', async () => {
    const update = await run([
      invoice({}),
      invoice({ billing_round: 1, fully_credited_at: day(3) }),
    ]);

    expect(update).not.toHaveBeenCalled();
  });
});
