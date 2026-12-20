import { InvoiceStatus, PaymentStatus, Prisma } from '@prisma/client';
import {
  collectCustomerErasureBlockers,
  type ErasureBlockerPrismaClient,
} from './customer-erasure-blockers.js';

function createMockClient(
  overrides: Partial<{
    invoices: unknown[];
    legacyDocuments: unknown[];
    vehicles: unknown[];
    workshopOrders: unknown[];
    salesOrders: unknown[];
    warrantyClaims: unknown[];
  }> = {},
): ErasureBlockerPrismaClient {
  return {
    invoice: {
      findMany: jest.fn().mockResolvedValue(overrides.invoices ?? []),
    },
    legacyDocument: {
      findMany: jest.fn().mockResolvedValue(overrides.legacyDocuments ?? []),
    },
    vehicle: {
      findMany: jest.fn().mockResolvedValue(overrides.vehicles ?? []),
    },
    workshopOrder: {
      findMany: jest.fn().mockResolvedValue(overrides.workshopOrders ?? []),
    },
    salesOrder: {
      findMany: jest.fn().mockResolvedValue(overrides.salesOrders ?? []),
    },
    warrantyClaim: {
      findMany: jest.fn().mockResolvedValue(overrides.warrantyClaims ?? []),
    },
  } as unknown as ErasureBlockerPrismaClient;
}

describe('collectCustomerErasureBlockers (AUT-2819)', () => {
  const tenantId = 'tenant-1';
  const customerId = 'cust-1';

  it('returns unblocked when all invoices are paid and no open orders or legacy items exist', async () => {
    const client = createMockClient({
      invoices: [
        {
          id: 'inv-paid',
          invoice_number: 'RE-2026-0001',
          draft_number: null,
          currency: 'EUR',
          total_gross: new Prisma.Decimal('500.00'),
          credit_notes: [],
          payments: [
            {
              id: 'pay-1',
              status: PaymentStatus.SETTLED,
              amount: new Prisma.Decimal('500.00'),
            },
          ],
        },
      ],
    });

    const summary = await collectCustomerErasureBlockers(
      client,
      tenantId,
      customerId,
    );

    expect(summary.blocked).toBe(false);
    expect(summary.totalCount).toBe(0);
    expect(summary.totalAmount).toBe('0.00');
    expect(summary.items).toEqual([]);
  });

  it('collects open invoices, legacy open items, open credits, workshop/sales orders, and warranty claims with exact count and sum', async () => {
    const client = createMockClient({
      invoices: [
        {
          id: 'inv-1',
          invoice_number: 'RE-2026-0010',
          draft_number: null,
          currency: 'EUR',
          total_gross: new Prisma.Decimal('15759.36'),
          credit_notes: [],
          payments: [],
        },
        {
          id: 'inv-credit',
          invoice_number: 'RE-2026-0011',
          draft_number: null,
          currency: 'EUR',
          total_gross: new Prisma.Decimal('100.00'),
          credit_notes: [],
          payments: [
            {
              id: 'pay-over',
              status: PaymentStatus.SETTLED,
              amount: new Prisma.Decimal('150.00'),
            },
          ],
        },
      ],
      legacyDocuments: [
        {
          id: 'leg-1',
          doc_no: 'ALT-2025-1',
          remaining_amount: new Prisma.Decimal('475.00'),
          currency: 'EUR',
        },
      ],
      vehicles: [
        {
          id: 'veh-1',
          plate: 'W-123AB',
          vin: null,
          reservation_deposit: new Prisma.Decimal('200.00'),
        },
      ],
      workshopOrders: [{ id: 'wo-1', order_number: 'WO-2026-0062' }],
      salesOrders: [{ id: 'so-1', order_number: 'SO-2026-0003' }],
      warrantyClaims: [{ id: 'wc-1', claim_number: 'GW-2026-0001' }],
    });

    const summary = await collectCustomerErasureBlockers(
      client,
      tenantId,
      customerId,
    );

    expect(summary.blocked).toBe(true);
    expect(summary.totalCount).toBe(7);
    // 15759.36 (open invoice) + 50.00 (credit) + 475.00 (legacy) + 200.00 (deposit) = 16484.36
    expect(summary.totalAmount).toBe('16484.36');
    expect(summary.countsByCategory).toEqual({
      OPEN_INVOICE: 1,
      OPEN_CREDIT: 2,
      OPEN_LEGACY_ITEM: 1,
      OPEN_WORKSHOP_ORDER: 1,
      OPEN_SALES_ORDER: 1,
      OPEN_WARRANTY_CLAIM: 1,
    });
  });

  it('scopes every blocker query to tenant_id', async () => {
    const client = createMockClient();

    await collectCustomerErasureBlockers(client, tenantId, customerId);

    expect(client.invoice.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: tenantId,
          customer_id: customerId,
          status: { notIn: [InvoiceStatus.DRAFT, InvoiceStatus.CANCELLED] },
        }),
      }),
    );
    expect(client.legacyDocument.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ tenant_id: tenantId }),
      }),
    );
    expect(client.workshopOrder.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ tenant_id: tenantId }),
      }),
    );
    expect(client.salesOrder.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ tenant_id: tenantId }),
      }),
    );
    expect(client.warrantyClaim.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ tenant_id: tenantId }),
      }),
    );
  });
});
