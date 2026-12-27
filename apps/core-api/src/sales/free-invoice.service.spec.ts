import { BadRequestException } from '@nestjs/common';

import { FreeInvoiceService } from './free-invoice.service.js';

const TENANT = 'tenant-1';

function setup(customerFound = true) {
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([{ id: 'site-1', is_active: true }]),
    site: {
      findFirstOrThrow: jest
        .fn()
        .mockResolvedValue({ legal_entity_id: 'le-1' }),
    },
    customer: {
      findFirst: jest.fn().mockResolvedValue(null),
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    salesOrder: { create: jest.fn().mockResolvedValue({ id: 'so-hidden' }) },
    invoice: { create: jest.fn().mockResolvedValue({ id: 'inv-1' }) },
  };
  const prisma = {
    customer: {
      findFirst: jest
        .fn()
        .mockResolvedValue(customerFound ? { id: 'cust-1' } : null),
    },
    $transaction: jest.fn((run: (client: typeof tx) => unknown) => run(tx)),
  };
  const service = new FreeInvoiceService(
    prisma as never,
    { validateTransactionDate: jest.fn() } as never,
    { getTenantId: jest.fn().mockResolvedValue(TENANT) } as never,
    { getSiteId: jest.fn().mockResolvedValue('site-1') } as never,
  );
  return { service, prisma, tx };
}

describe('FreeInvoiceService', () => {
  it('creates an empty draft on a hidden order in the active site of the tenant', async () => {
    const { service, prisma, tx } = setup();

    await expect(service.createDraft('cust-1')).resolves.toEqual({
      id: 'inv-1',
    });

    expect(prisma.customer.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: 'cust-1', tenant_id: TENANT }),
      }),
    );
    const order = tx.salesOrder.create.mock.calls[0][0].data;
    expect(order).toMatchObject({
      tenant_id: TENANT,
      site_id: 'site-1',
      customer_id: 'cust-1',
      status: 'CONFIRMED',
      invoice_only: true,
    });
    expect(order.order_number).toMatch(/^FREE-/);
    expect(order.items).toBeUndefined();
    const invoice = tx.invoice.create.mock.calls[0][0].data;
    expect(invoice).toMatchObject({
      tenant_id: TENANT,
      customer_id: 'cust-1',
      sales_order_id: 'so-hidden',
      legal_entity_id: 'le-1',
      status: 'DRAFT',
    });
    expect(invoice.invoice_number).toBeUndefined();
    expect(invoice.items).toBeUndefined();
  });

  it('rejects a customer of another tenant and writes nothing', async () => {
    const { service, prisma, tx } = setup(false);

    await expect(service.createDraft('foreign')).rejects.toThrow(
      BadRequestException,
    );

    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(tx.salesOrder.create).not.toHaveBeenCalled();
  });
});
