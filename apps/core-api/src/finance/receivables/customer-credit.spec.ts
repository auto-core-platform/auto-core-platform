import { describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { sumCustomerCredit } from './customer-credit.js';

const dec = (value: string) => new Prisma.Decimal(value);

function prismaWith(opts: {
  paid?: { invoice_id: string; _sum: { amount: Prisma.Decimal } }[];
  credited?: {
    original_invoice_id: string;
    _sum: { total_gross: Prisma.Decimal };
  }[];
  invoices?: { id: string; total_gross: Prisma.Decimal }[];
  writtenOff?: { invoice_id: string; _sum: { amount: Prisma.Decimal } }[];
  advances?: string;
}) {
  const mocks = {
    advanceAggregate: vi.fn().mockResolvedValue({
      _sum: { remaining_amount: opts.advances ? dec(opts.advances) : null },
    }),
    paymentGroupBy: vi.fn().mockResolvedValue(opts.paid ?? []),
    creditGroupBy: vi.fn().mockResolvedValue(opts.credited ?? []),
    invoiceFindMany: vi.fn().mockResolvedValue(opts.invoices ?? []),
    writeOffGroupBy: vi.fn().mockResolvedValue(opts.writtenOff ?? []),
  };
  const prisma = {
    payment: { groupBy: mocks.paymentGroupBy },
    creditNote: { groupBy: mocks.creditGroupBy },
    invoice: { findMany: mocks.invoiceFindMany },
    invoiceWriteOff: { groupBy: mocks.writeOffGroupBy },
    customerAdvance: { aggregate: mocks.advanceAggregate },
  } as unknown as PrismaService;
  return { prisma, ...mocks };
}

describe('sumCustomerCredit', () => {
  it('sums overpayment after credit notes and ignores underpaid invoices', async () => {
    const { prisma } = prismaWith({
      paid: [
        { invoice_id: 'a', _sum: { amount: dec('161.40') } },
        { invoice_id: 'b', _sum: { amount: dec('40.00') } },
      ],
      credited: [
        { original_invoice_id: 'a', _sum: { total_gross: dec('161.40') } },
      ],
      invoices: [
        { id: 'a', total_gross: dec('161.40') },
        { id: 'b', total_gross: dec('100.00') },
      ],
    });
    await expect(sumCustomerCredit(prisma, 't1', 'c1', ['s1'])).resolves.toBe(
      '161.40',
    );
  });

  it('counts a written-off rest as settled, but never as money to refund (AUT-2915)', async () => {
    const { prisma } = prismaWith({
      paid: [{ invoice_id: 'a', _sum: { amount: dec('97.00') } }],
      credited: [
        { original_invoice_id: 'a', _sum: { total_gross: dec('10.00') } },
      ],
      writtenOff: [{ invoice_id: 'a', _sum: { amount: dec('3.00') } }],
      invoices: [{ id: 'a', total_gross: dec('100.00') }],
    });
    await expect(sumCustomerCredit(prisma, 't1', 'c1', ['s1'])).resolves.toBe(
      '10.00',
    );
  });

  it('returns 0.00 without sites or payments and credit notes, without reading invoices', async () => {
    const { prisma, invoiceFindMany, paymentGroupBy } = prismaWith({});
    await expect(sumCustomerCredit(prisma, 't1', 'c1', [])).resolves.toBe(
      '0.00',
    );
    expect(paymentGroupBy).not.toHaveBeenCalled();
    await expect(sumCustomerCredit(prisma, 't1', 'c1', ['s1'])).resolves.toBe(
      '0.00',
    );
    expect(invoiceFindMany).not.toHaveBeenCalled();
  });

  it('adds money received without an invoice, scoped to tenant and sites (AUT-2925)', async () => {
    const { prisma, advanceAggregate } = prismaWith({ advances: '250.00' });
    await expect(sumCustomerCredit(prisma, 't1', 'c1', ['s1'])).resolves.toBe(
      '250.00',
    );
    expect(advanceAggregate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenant_id: 't1',
          customer_id: 'c1',
          site_id: { in: ['s1'] },
          reversed_at: null,
        },
      }),
    );
  });

  it('scopes every read to tenant, customer and the given sites', async () => {
    const { prisma, paymentGroupBy, creditGroupBy, invoiceFindMany } =
      prismaWith({
        paid: [{ invoice_id: 'a', _sum: { amount: dec('1.00') } }],
        invoices: [{ id: 'a', total_gross: dec('1.00') }],
      });
    await sumCustomerCredit(prisma, 'tenant-x', 'cust-y', ['site-a']);
    const scope = expect.objectContaining({
      tenant_id: 'tenant-x',
      customer_id: 'cust-y',
      site_id: { in: ['site-a'] },
    });
    expect(paymentGroupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: 'tenant-x',
          invoice: scope,
        }),
      }),
    );
    expect(creditGroupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: 'tenant-x',
          original_invoice: scope,
        }),
      }),
    );
    expect(invoiceFindMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: scope }),
    );
  });
});
