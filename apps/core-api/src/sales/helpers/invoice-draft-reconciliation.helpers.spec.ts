import { beforeEach, describe, expect, it, vi } from 'vitest';
import { INVOICE_ITEM_LINE_ORDER } from './document-line-order.js';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { InvoiceStatus } from '@prisma/client';
import {
  DRAFT_SALES_ORDER_SELECT,
  reconcileDraftInvoiceItems,
} from './invoice-draft-reconciliation.helpers.js';

describe('invoice-draft-reconciliation.helpers', () => {
  const tx = {
    invoice: {
      updateMany: vi.fn(),
      findFirst: vi.fn(),
    },
    invoiceItem: {
      deleteMany: vi.fn(),
      createMany: vi.fn(),
    },
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('replaces draft invoice items atomically', async () => {
    tx.invoice.updateMany.mockResolvedValue({ count: 1 });
    tx.invoice.findFirst.mockResolvedValue({
      id: 'inv-1',
      status: InvoiceStatus.DRAFT,
      items: [{ id: 'line-1' }],
    });

    const result = await reconcileDraftInvoiceItems(tx as never, {
      invoiceId: 'inv-1',
      tenantId: 'tenant-1',
      headerData: {
        customer_id: 'customer-1',
        total_net: 20,
        total_tax: 4,
        total_gross: 24,
      },
      formattedItems: [
        {
          tenant_id: 'tenant-1',
          description: 'Filter',
          quantity: 1,
          unit_price: 20,
          tax_rate: 20,
          revenue_group_name: null,
        },
      ],
    });

    expect(result.items).toHaveLength(1);
    expect(tx.invoiceItem.deleteMany).toHaveBeenCalledWith({
      where: { invoice_id: 'inv-1', tenant_id: 'tenant-1' },
    });
    expect(tx.invoiceItem.createMany).toHaveBeenCalled();
  });

  it('keeps workshop line id on each row from the payload, independent of payload order', async () => {
    tx.invoice.updateMany.mockResolvedValue({ count: 1 });
    tx.invoice.findFirst.mockResolvedValue({
      id: 'inv-1',
      status: InvoiceStatus.DRAFT,
      items: [],
    });

    await reconcileDraftInvoiceItems(tx as never, {
      invoiceId: 'inv-1',
      tenantId: 'tenant-1',
      headerData: {
        customer_id: 'customer-1',
        total_net: 110,
        total_tax: 20,
        total_gross: 130,
      },
      formattedItems: [
        {
          tenant_id: 'tenant-1',
          description: 'Small exempt',
          quantity: 1,
          unit_price: 10,
          tax_rate: 0,
          workshop_task_line_item_id: 'wtl-small',
          revenue_group_name: null,
        },
        {
          tenant_id: 'tenant-1',
          description: 'Taxable labor',
          quantity: 1,
          unit_price: 100,
          tax_rate: 20,
          workshop_task_line_item_id: 'wtl-large',
          revenue_group_name: null,
        },
      ],
    });

    expect(tx.invoiceItem.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          workshop_task_line_item_id: 'wtl-small',
          tax_rate: 0,
          unit_price: 10,
        }),
        expect.objectContaining({
          workshop_task_line_item_id: 'wtl-large',
          tax_rate: 20,
          unit_price: 100,
        }),
      ],
    });
  });

  it('AUT-1629: saves positions and reloads the draft lines in document order', async () => {
    tx.invoice.updateMany.mockResolvedValue({ count: 1 });
    tx.invoice.findFirst.mockResolvedValue({ id: 'inv-1', items: [] });
    const line = (description: string, position: number) => ({
      tenant_id: 'tenant-1',
      description,
      quantity: 1,
      unit_price: 1,
      tax_rate: 20,
      revenue_group_name: null,
      position,
    });

    await reconcileDraftInvoiceItems(tx as never, {
      invoiceId: 'inv-1',
      tenantId: 'tenant-1',
      headerData: {
        customer_id: 'customer-1',
        total_net: 2,
        total_tax: 0.4,
        total_gross: 2.4,
      },
      formattedItems: [line('B', 0), line('A', 1)],
    });

    expect(tx.invoiceItem.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({ description: 'B', position: 0 }),
        expect.objectContaining({ description: 'A', position: 1 }),
      ],
    });
    expect(tx.invoice.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        include: {
          items: {
            orderBy: INVOICE_ITEM_LINE_ORDER,
          },
          // AUT-4910: the save answer keeps the order number of the draft page.
          sales_order: { select: DRAFT_SALES_ORDER_SELECT },
        },
      }),
    );
  });

  it('rejects updates when invoice is no longer draft', async () => {
    tx.invoice.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      reconcileDraftInvoiceItems(tx as never, {
        invoiceId: 'inv-1',
        tenantId: 'tenant-1',
        headerData: {
          customer_id: 'customer-1',
          total_net: 20,
          total_tax: 4,
          total_gross: 24,
        },
        formattedItems: [],
      }),
    ).rejects.toMatchObject({
      status: 409,
      response: { code: 'INVOICE_NOT_DRAFT' },
    });
  });

  it('throws when refreshed invoice is missing', async () => {
    tx.invoice.updateMany.mockResolvedValue({ count: 1 });
    tx.invoice.findFirst.mockResolvedValue(null);

    await expect(
      reconcileDraftInvoiceItems(tx as never, {
        invoiceId: 'inv-1',
        tenantId: 'tenant-1',
        headerData: {
          customer_id: 'customer-1',
          total_net: 20,
          total_tax: 4,
          total_gross: 24,
        },
        formattedItems: [],
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
