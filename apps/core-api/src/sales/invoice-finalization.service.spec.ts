import { INVOICE_ITEM_LINE_ORDER } from './helpers/document-line-order.js';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { InvoiceStatus, Prisma, SalesOrderStatus } from '@prisma/client';
import type { StockMoveService } from '../inventory/stock-move.service.js';
import type { AtpService } from '../inventory/atp.service.js';
import type { InvoiceSnapshotCommitService } from '../invoices/invoice-snapshot-commit.service.js';
import { InvoiceFinalizationService } from './invoice-finalization.service.js';
import { invoiceNumberTableMocks } from '../finance/legal-entity-finance-settings.spec.support.js';

describe('InvoiceFinalizationService', () => {
  let service: InvoiceFinalizationService;

  const atpService = {
    calculateAtp: jest.fn(
      (stock: {
        quantity_on_hand: Prisma.Decimal | number;
        quantity_reserved: Prisma.Decimal | number;
      }) => ({
        quantityAvailable: new Prisma.Decimal(stock.quantity_on_hand).sub(
          stock.quantity_reserved,
        ),
      }),
    ),
    deductOnHandForSale: jest.fn(),
  } as unknown as AtpService;
  const stockMoveService = {
    moveWithinSite: jest.fn(),
  } as unknown as StockMoveService;
  const prepareV2Snapshot = jest.fn().mockResolvedValue({
    snapshot: { schema_version: 2 },
    ownership: { siteId: 'site-1', legalEntityId: 'le-1' },
    dueDate: new Date(),
    supplyFrom: new Date(),
    supplyTo: new Date(),
  });
  const lockCommitmentContext = jest.fn().mockResolvedValue({});
  const lockInvoiceRow = jest.fn().mockResolvedValue(undefined);
  const snapshotCommit = {
    prepareV2Snapshot,
    lockCommitmentContext,
    lockInvoiceRow,
    persistV2Snapshot: jest.fn().mockResolvedValue(undefined),
  } as unknown as InvoiceSnapshotCommitService;

  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    user: { findFirst: jest.fn().mockResolvedValue({ id: 'user-owner-1' }) },
    ...invoiceNumberTableMocks(),
    financeSettings: { updateMany: jest.fn() },
    invoiceSequence: {
      upsert: jest.fn().mockResolvedValue({ current: 1 }),
    },
    inventoryStock: {
      findMany: jest.fn().mockResolvedValue([]),
      updateMany: jest.fn(),
      findFirst: jest.fn(),
    },
    inventoryTransaction: {
      createMany: jest.fn(),
      createManyAndReturn: jest.fn().mockResolvedValue([{ seq: BigInt(1) }]),
    },
    invoiceDownPayment: { findMany: jest.fn().mockResolvedValue([]) },
    invoice: {
      count: jest.fn().mockResolvedValue(0),
      updateMany: jest.fn(),
      findFirst: jest.fn(),
    },
    salesOrder: {
      findFirst: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      updateMany: jest.fn(),
    },
    auditLog: { createMany: jest.fn() },
    salesOrderItem: {
      findMany: jest.fn().mockResolvedValue([]),
      updateMany: jest.fn(),
    },
    salesOrderItemReservation: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    salesOrderItemPick: {
      findMany: jest.fn().mockResolvedValue([]),
      updateMany: jest.fn(),
    },
  };

  const inventoryValuationService = {
    lockForCostDecision: jest.fn().mockResolvedValue(undefined),
    prepareAndLockBatch: jest.fn().mockResolvedValue({
      stampedCostBasisByIndex: [],
      commit: jest.fn().mockResolvedValue(undefined),
    }),
  } as never;

  const defaultAudit = { recordTenantMutation: jest.fn() };

  beforeEach(() => {
    service = new InvoiceFinalizationService(
      atpService,
      snapshotCommit,
      inventoryValuationService,
      stockMoveService,
      defaultAudit as never,
    );
    jest.clearAllMocks();
    tx.invoiceSequence.upsert.mockResolvedValue({ current: 1 });
    tx.$queryRaw.mockResolvedValue([]);
    tx.inventoryTransaction.createManyAndReturn.mockResolvedValue([
      { seq: BigInt(1) },
    ]);
    jest.mocked(atpService.deductOnHandForSale).mockResolvedValue(undefined);
  });

  it('finalizes invoice and transitions linked sales order', async () => {
    tx.invoice.updateMany.mockResolvedValue({ count: 1 });
    tx.invoice.findFirst
      .mockResolvedValueOnce({
        id: 'inv-1',
        status: InvoiceStatus.DRAFT,
        items: [],
        customer: { id: 'customer-1' },
        vehicle: null,
      })
      .mockResolvedValueOnce({
        id: 'inv-1',
        status: InvoiceStatus.FINALIZED,
        items: [],
        customer: { id: 'customer-1' },
      });
    tx.salesOrder.findFirst.mockResolvedValue({
      status: SalesOrderStatus.COMPLETED,
    });
    tx.salesOrder.updateMany.mockResolvedValue({ count: 1 });

    const result = await service.finalizeInTransaction(
      tx as never,
      'tenant-1',
      {
        id: 'inv-1',
        sales_order_id: 'so-1',
        status: InvoiceStatus.DRAFT,
        items: [],
      } as never,
    );

    expect(tx.invoice.findFirst).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        include: expect.objectContaining({
          items: {
            orderBy: INVOICE_ITEM_LINE_ORDER,
          },
        }),
      }),
    );
    expect(result.status).toBe(InvoiceStatus.FINALIZED);
    // AUT-3315: the invoice is dated on the day it is issued.
    expect(lockCommitmentContext).toHaveBeenCalledWith(
      tx,
      'tenant-1',
      expect.objectContaining({ id: 'inv-1' }),
      null,
    );
    expect(prepareV2Snapshot).toHaveBeenCalledWith(
      expect.objectContaining({ lockInvoiceRow: false }),
    );
    expect(tx.salesOrder.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'so-1',
        tenant_id: 'tenant-1',
        site_id: 'site-1',
        status: SalesOrderStatus.COMPLETED,
      },
      data: { status: SalesOrderStatus.INVOICED },
    });
  });

  it('AUT-3317: refuses an invoice that was issued before the row lock and allocates no number', async () => {
    tx.invoice.findFirst.mockResolvedValue({
      id: 'inv-1',
      status: InvoiceStatus.FINALIZED,
      items: [],
      customer: { id: 'customer-1' },
      vehicle: null,
    });

    await expect(
      service.finalizeInTransaction(tx as never, 'tenant-1', {
        id: 'inv-1',
        sales_order_id: 'so-1',
        status: InvoiceStatus.DRAFT,
        items: [],
      } as never),
    ).rejects.toMatchObject({ response: { code: 'INVOICE_NOT_DRAFT' } });
    expect(prepareV2Snapshot).not.toHaveBeenCalled();
    expect(tx.invoiceSequence.upsert).not.toHaveBeenCalled();
  });

  it('returns 409 when invoice status transition is stale', async () => {
    tx.invoice.findFirst.mockResolvedValue({
      id: 'inv-1',
      status: InvoiceStatus.DRAFT,
      items: [],
      customer: { id: 'customer-1' },
      vehicle: null,
    });
    tx.invoice.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      service.finalizeInTransaction(tx as never, 'tenant-1', {
        id: 'inv-1',
        sales_order_id: 'so-1',
        status: InvoiceStatus.DRAFT,
        items: [],
      } as never),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('returns 409 when linked sales order status changed concurrently', async () => {
    tx.invoice.updateMany.mockResolvedValue({ count: 1 });
    tx.invoice.findFirst
      .mockResolvedValueOnce({
        id: 'inv-1',
        status: InvoiceStatus.DRAFT,
        items: [],
        customer: { id: 'customer-1' },
        vehicle: null,
      })
      .mockResolvedValueOnce({
        id: 'inv-1',
        status: InvoiceStatus.FINALIZED,
        items: [],
        customer: true,
      });
    tx.salesOrder.findFirst.mockResolvedValue({
      status: SalesOrderStatus.COMPLETED,
    });
    tx.salesOrder.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      service.finalizeInTransaction(tx as never, 'tenant-1', {
        id: 'inv-1',
        sales_order_id: 'so-1',
        status: InvoiceStatus.DRAFT,
        items: [],
      } as never),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('throws when finalized invoice cannot be reloaded', async () => {
    tx.invoice.findFirst
      .mockResolvedValueOnce({
        id: 'inv-1',
        status: InvoiceStatus.DRAFT,
        items: [],
        customer: { id: 'customer-1' },
        vehicle: null,
      })
      .mockResolvedValueOnce(null);
    tx.invoice.updateMany.mockResolvedValue({ count: 1 });

    await expect(
      service.finalizeInTransaction(tx as never, 'tenant-1', {
        id: 'inv-1',
        sales_order_id: 'so-1',
        status: InvoiceStatus.DRAFT,
        items: [],
      } as never),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('does not transition the invoice when ATP rejects a sale deduction', async () => {
    tx.invoice.findFirst.mockResolvedValue({
      id: 'inv-1',
      status: InvoiceStatus.DRAFT,
      items: [
        {
          catalog_item_id: 'catalog-1',
          description: 'Filter',
          quantity: 1,
        },
      ],
      customer: { id: 'customer-1' },
      vehicle: null,
    });
    tx.inventoryStock.findMany.mockResolvedValue([
      {
        id: 'stock-1',
        catalog_item_id: 'catalog-1',
        location_id: 'loc-1',
        quantity_on_hand: 2,
        quantity_reserved: 0,
      },
    ]);
    jest
      .mocked(atpService.deductOnHandForSale)
      .mockRejectedValue(new ConflictException('Insufficient ATP'));

    await expect(
      service.finalizeInTransaction(tx as never, 'tenant-1', {
        id: 'inv-1',
        sales_order_id: 'so-1',
        status: InvoiceStatus.DRAFT,
        items: [
          {
            catalog_item_id: 'catalog-1',
            description: 'Filter',
            quantity: 1,
          },
        ],
      } as never),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(tx.invoice.updateMany).not.toHaveBeenCalled();
    expect(tx.inventoryTransaction.createMany).not.toHaveBeenCalled();
  });

  it('AUT-3328: refuses unconfirmed unusual dates before a number is allocated', async () => {
    const inAWeek = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    tx.invoice.findFirst.mockResolvedValueOnce({
      id: 'inv-1',
      status: InvoiceStatus.DRAFT,
      items: [],
      customer: { id: 'customer-1' },
      vehicle: null,
      supply_date_from: inAWeek,
    });

    await expect(
      service.finalizeInTransaction(tx as never, 'tenant-1', {
        id: 'inv-1',
        sales_order_id: 'so-1',
        workshop_order_id: null,
        vehicle_sale_id: null,
        status: InvoiceStatus.DRAFT,
        items: [],
      } as never),
    ).rejects.toMatchObject({
      response: { code: 'INVOICE_DATES_UNCONFIRMED' },
    });
    expect(prepareV2Snapshot).not.toHaveBeenCalled();
    expect(tx.invoiceSequence.upsert).not.toHaveBeenCalled();
  });

  it('rejects source-less invoice finalization', async () => {
    await expect(
      service.finalizeInTransaction(tx as never, 'tenant-1', {
        id: 'inv-1',
        sales_order_id: null,
        workshop_order_id: null,
        vehicle_sale_id: null,
        status: InvoiceStatus.DRAFT,
        items: [],
      } as never),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('does not consume an invoice number when snapshot validation fails', async () => {
    prepareV2Snapshot.mockRejectedValue(
      new BadRequestException({
        code: 'SELLER_IDENTITY_INCOMPLETE',
        missingFields: ['vat_id'],
      }),
    );
    tx.invoice.findFirst.mockResolvedValue({
      id: 'inv-1',
      status: InvoiceStatus.DRAFT,
      items: [],
      customer: { id: 'customer-1' },
      vehicle: null,
    });

    await expect(
      service.finalizeInTransaction(tx as never, 'tenant-1', {
        id: 'inv-1',
        sales_order_id: 'so-1',
        status: InvoiceStatus.DRAFT,
        items: [],
      } as never),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(tx.invoiceSequence.upsert).not.toHaveBeenCalled();
    expect(tx.invoice.updateMany).not.toHaveBeenCalled();
    expect(tx.inventoryStock.findMany).not.toHaveBeenCalled();
  });

  it('rejects workshop-sourced drafts on the sales finalize path', async () => {
    await expect(
      service.finalizeInTransaction(tx as never, 'tenant-1', {
        id: 'inv-1',
        sales_order_id: null,
        workshop_order_id: 'wo-1',
        vehicle_sale_id: null,
        status: InvoiceStatus.DRAFT,
        items: [],
      } as never),
    ).rejects.toMatchObject({
      response: {
        code: 'SOURCE_DOCUMENT_REQUIRED',
      },
    });
  });

  it('deducts inventory and transitions sales order using ownership site', async () => {
    prepareV2Snapshot.mockResolvedValue({
      snapshot: { schema_version: 2 },
      ownership: { siteId: 'ownership-site', legalEntityId: 'le-1' },
      dueDate: new Date(),
      supplyFrom: new Date(),
      supplyTo: new Date(),
    });
    tx.invoice.updateMany.mockResolvedValue({ count: 1 });
    tx.invoice.findFirst
      .mockResolvedValueOnce({
        id: 'inv-1',
        status: InvoiceStatus.DRAFT,
        items: [
          {
            catalog_item_id: 'catalog-1',
            description: 'Filter',
            quantity: 1,
          },
        ],
        customer: { id: 'customer-1' },
        vehicle: null,
      })
      .mockResolvedValueOnce({
        id: 'inv-1',
        status: InvoiceStatus.FINALIZED,
        items: [],
        customer: { id: 'customer-1' },
      });
    tx.inventoryStock.findMany.mockResolvedValue([
      {
        id: 'stock-1',
        catalog_item_id: 'catalog-1',
        location_id: 'loc-1',
        quantity_on_hand: 10,
        quantity_reserved: 0,
      },
    ]);
    tx.salesOrder.findFirst.mockResolvedValue({
      status: SalesOrderStatus.COMPLETED,
    });
    tx.salesOrder.updateMany.mockResolvedValue({ count: 1 });

    await service.finalizeInTransaction(
      tx as never,
      'tenant-1',
      {
        id: 'inv-1',
        sales_order_id: 'so-1',
        status: InvoiceStatus.DRAFT,
        items: [
          {
            catalog_item_id: 'catalog-1',
            description: 'Filter',
            quantity: 1,
          },
        ],
      } as never,
      { userId: 'firebase-1' },
    );

    expect(tx.user.findFirst).toHaveBeenCalledWith({
      where: { firebaseUid: 'firebase-1' },
      select: { id: true },
    });
    expect(tx.inventoryTransaction.createManyAndReturn).toHaveBeenCalledWith(
      expect.objectContaining({
        data: [
          expect.objectContaining({
            type: 'SALE_ISSUE',
            created_by_user_id: 'user-owner-1',
          }),
        ],
      }),
    );
    expect(tx.inventoryStock.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          location: expect.objectContaining({
            site_id: 'ownership-site',
          }),
        }),
      }),
    );
    expect(tx.salesOrder.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'so-1',
        tenant_id: 'tenant-1',
        site_id: 'ownership-site',
        status: SalesOrderStatus.COMPLETED,
      },
      data: { status: SalesOrderStatus.INVOICED },
    });
  });

  describe('customer block_level enforcement (AUT-639)', () => {
    it.each(['INVOICING', 'ALL'] as const)(
      'rejects finalisation when customer has block_level = %s without override',
      async (blockLevel) => {
        tx.invoice.findFirst.mockResolvedValueOnce({
          id: 'inv-1',
          status: InvoiceStatus.DRAFT,
          items: [],
          customer: {
            id: 'customer-1',
            block_level: blockLevel,
            block_reason: 'Offene Mahnung',
          },
          vehicle: null,
        });

        await expect(
          service.finalizeInTransaction(tx as never, 'tenant-1', {
            id: 'inv-1',
            sales_order_id: 'so-1',
            status: InvoiceStatus.DRAFT,
            items: [],
          } as never),
        ).rejects.toMatchObject({
          status: 400,
          response: {
            code: 'CUSTOMER_BLOCKED_INVOICING',
          },
        });
        expect(tx.invoice.updateMany).not.toHaveBeenCalled();
      },
    );

    it.each(['ADMIN', 'SALES', 'TECH', 'ACCOUNTANT'] as const)(
      'rejects override with 403 for non-OWNER role %s',
      async (role) => {
        tx.invoice.findFirst.mockResolvedValueOnce({
          id: 'inv-1',
          status: InvoiceStatus.DRAFT,
          items: [],
          customer: {
            id: 'customer-1',
            block_level: 'INVOICING',
            block_reason: 'Offene Mahnung',
          },
          vehicle: null,
        });

        await expect(
          service.finalizeInTransaction(
            tx as never,
            'tenant-1',
            {
              id: 'inv-1',
              sales_order_id: 'so-1',
              status: InvoiceStatus.DRAFT,
              items: [],
            } as never,
            {
              override: {
                overrideCustomerBlock: true,
                blockOverrideReason: 'Freigabe durch GF',
              },
              userRole: role,
              userId: 'user-1',
            },
          ),
        ).rejects.toMatchObject({
          status: 403,
          response: {
            code: 'CUSTOMER_BLOCK_OVERRIDE_FORBIDDEN',
          },
        });
      },
    );

    it('allows OWNER override with reason and writes an audit entry', async () => {
      tx.invoice.updateMany.mockResolvedValue({ count: 1 });
      tx.invoice.findFirst
        .mockResolvedValueOnce({
          id: 'inv-1',
          status: InvoiceStatus.DRAFT,
          items: [],
          customer: {
            id: 'customer-1',
            block_level: 'INVOICING',
            block_reason: 'Offene Mahnung',
          },
          vehicle: null,
        })
        .mockResolvedValueOnce({
          id: 'inv-1',
          status: InvoiceStatus.FINALIZED,
          items: [],
          customer: { id: 'customer-1' },
        });
      tx.salesOrder.findFirst.mockResolvedValue({
        status: SalesOrderStatus.COMPLETED,
      });
      tx.salesOrder.updateMany.mockResolvedValue({ count: 1 });
      const auditService = {
        recordTenantMutation: jest.fn().mockResolvedValue(undefined),
      };
      const serviceWithAudit = new InvoiceFinalizationService(
        atpService,
        snapshotCommit,
        inventoryValuationService,
        stockMoveService,
        auditService as never,
      );

      const result = await serviceWithAudit.finalizeInTransaction(
        tx as never,
        'tenant-1',
        {
          id: 'inv-1',
          sales_order_id: 'so-1',
          status: InvoiceStatus.DRAFT,
          items: [],
        } as never,
        {
          override: {
            overrideCustomerBlock: true,
            blockOverrideReason: 'Anzahlung eingegangen',
          },
          userRole: 'OWNER',
          userId: 'owner-1',
        },
      );

      expect(result.status).toBe(InvoiceStatus.FINALIZED);
      expect(auditService.recordTenantMutation).toHaveBeenCalledWith(
        expect.objectContaining({
          entityType: 'Invoice',
          entityId: 'inv-1',
          actorUserId: 'owner-1',
          source: 'customer_block_override',
          after: expect.objectContaining({
            customer_id: 'customer-1',
            block_level: 'INVOICING',
            override_reason: 'Anzahlung eingegangen',
          }),
        }),
        tx,
      );
    });
  });

  describe('AUT-4437: unbilled order quantity', () => {
    const invoice = {
      id: 'inv-1',
      sales_order_id: 'so-1',
      status: InvoiceStatus.DRAFT,
      items: [],
    } as never;

    beforeEach(() => {
      tx.invoice.findFirst.mockReset();
      tx.invoice.findFirst
        .mockResolvedValueOnce({
          id: 'inv-1',
          status: InvoiceStatus.DRAFT,
          items: [],
          customer: { id: 'customer-1' },
          vehicle: null,
        })
        .mockResolvedValueOnce({
          id: 'inv-1',
          status: InvoiceStatus.FINALIZED,
          items: [],
          customer: { id: 'customer-1' },
        });
      tx.invoice.updateMany.mockResolvedValue({ count: 1 });
      tx.salesOrder.findFirst.mockResolvedValue({
        status: SalesOrderStatus.COMPLETED,
      });
      tx.salesOrder.updateMany.mockResolvedValue({ count: 1 });
      // The invoice has no line, so the whole order line is missing.
      tx.salesOrderItem.findMany.mockResolvedValue([
        {
          catalog_item_id: null,
          description: 'Delivery',
          quantity: new Prisma.Decimal(2),
          unit_price: new Prisma.Decimal(25),
          catalog_item: null,
        },
      ]);
    });

    afterEach(() => {
      tx.salesOrderItem.findMany.mockResolvedValue([]);
    });

    it('refuses before a number is allocated when the drop is not confirmed', async () => {
      await expect(
        service.finalizeInTransaction(tx as never, 'tenant-1', invoice),
      ).rejects.toMatchObject({
        response: {
          code: 'SALES_ORDER_QUANTITY_UNBILLED',
          unbilledLines: [expect.objectContaining({ missing: '2' })],
        },
      });
      expect(tx.invoiceSequence.upsert).not.toHaveBeenCalled();
      expect(tx.salesOrder.updateMany).not.toHaveBeenCalled();
      expect(defaultAudit.recordTenantMutation).not.toHaveBeenCalled();
    });

    it('issues and writes the choice to the audit log when the drop is confirmed', async () => {
      await service.finalizeInTransaction(tx as never, 'tenant-1', invoice, {
        dropUnbilledQuantity: true,
      });

      expect(defaultAudit.recordTenantMutation).toHaveBeenCalledWith(
        expect.objectContaining({
          entityType: 'SalesOrder',
          entityId: 'so-1',
          source: 'sales_order_unbilled_dropped',
          after: expect.objectContaining({
            invoice_id: 'inv-1',
            dropped_quantities: [expect.objectContaining({ missing: '2' })],
          }),
        }),
        tx,
      );
      expect(tx.salesOrder.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: { status: SalesOrderStatus.INVOICED },
        }),
      );
    });
  });

  describe("AUT-4910: the customer's order number", () => {
    const invoice = {
      id: 'inv-1',
      sales_order_id: 'so-1',
      status: InvoiceStatus.DRAFT,
      items: [],
    } as never;
    /** A private person ordered; the company that gets the bill has the mark. */
    const draft = {
      id: 'inv-1',
      status: InvoiceStatus.DRAFT,
      items: [],
      customer_id: 'company-1',
      customer: { id: 'company-1', requires_order_number: true },
      vehicle: null,
    };

    const order = (
      payer_order_number: string | null,
      bill_to_customer_id = 'company-1',
    ) => ({
      id: 'so-1',
      customer_id: 'private-1',
      bill_to_customer_id,
      payer_order_number,
    });

    beforeEach(() => {
      tx.invoice.findFirst.mockReset();
      tx.invoice.findFirst
        .mockResolvedValueOnce(draft)
        .mockResolvedValueOnce({ ...draft, status: InvoiceStatus.FINALIZED });
      tx.invoice.updateMany.mockResolvedValue({ count: 1 });
      tx.salesOrder.findFirst.mockResolvedValue({
        status: SalesOrderStatus.COMPLETED,
      });
      tx.salesOrder.updateMany.mockResolvedValue({ count: 1 });
      tx.salesOrder.findMany.mockResolvedValue([order(null)]);
    });

    afterEach(() => {
      tx.salesOrder.findMany.mockResolvedValue([]);
    });

    const finalize = (context?: object) =>
      service.finalizeInTransaction(tx as never, 'tenant-1', invoice, context);

    it('uses the mark of invoice.customer and refuses before a number is allocated', async () => {
      await expect(finalize()).rejects.toMatchObject({
        status: 409,
        response: { code: 'SALES_ORDER_NUMBER_MISSING' },
      });
      expect(tx.salesOrder.findMany).toHaveBeenCalledWith({
        where: { id: 'so-1', tenant_id: 'tenant-1' },
        select: {
          id: true,
          customer_id: true,
          bill_to_customer_id: true,
          payer_order_number: true,
        },
      });
      expect(tx.invoiceSequence.upsert).not.toHaveBeenCalled();
      expect(tx.invoice.updateMany).not.toHaveBeenCalled();
    });

    it('does not count the number of an order that another recipient gave', async () => {
      tx.salesOrder.findMany.mockResolvedValue([order('PO-1', 'company-2')]);

      await expect(finalize()).rejects.toMatchObject({
        response: { code: 'SALES_ORDER_NUMBER_MISSING' },
      });
      expect(tx.invoiceSequence.upsert).not.toHaveBeenCalled();
    });

    it('refuses the reason of another role with 403', async () => {
      await expect(
        finalize({
          payerReferenceOverrideReason: 'Fax folgt',
          userRole: 'ACCOUNTING',
        }),
      ).rejects.toMatchObject({
        response: { code: 'SALES_ORDER_NUMBER_OVERRIDE_FORBIDDEN' },
      });
      expect(tx.invoiceSequence.upsert).not.toHaveBeenCalled();
    });

    it('issues with the reason of an owner and audits it', async () => {
      await finalize({
        payerReferenceOverrideReason: 'Fax folgt',
        userRole: 'OWNER',
        userId: 'owner-1',
      });

      expect(tx.auditLog.createMany).toHaveBeenCalledWith({
        data: [
          expect.objectContaining({
            entity_id: 'so-1',
            actor_user_id: 'owner-1',
            after: { reason: 'Fax folgt', missingOrderNumber: true },
          }),
        ],
      });
    });

    it('issues when the order has the number', async () => {
      tx.salesOrder.findMany.mockResolvedValue([order('PO-1')]);

      await expect(finalize()).resolves.toMatchObject({
        status: InvoiceStatus.FINALIZED,
      });
      expect(tx.auditLog.createMany).not.toHaveBeenCalled();
    });
  });
});
