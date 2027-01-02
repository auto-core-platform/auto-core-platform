import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { InvoiceStatus, Prisma, SalesOrderStatus } from '@prisma/client';
import type { StockMoveService } from '../inventory/stock-move.service.js';
import type { AtpService } from '../inventory/atp.service.js';
import type { InvoiceSnapshotCommitService } from '../invoices/invoice-snapshot-commit.service.js';
import { invoiceNumberTableMocks } from '../finance/legal-entity-finance-settings.spec.support.js';

function asyncMock() {
  return vi.fn<(args: unknown) => Promise<unknown>>();
}

const mockStartSpan = vi.fn();
const mockGetClient = vi.fn();

vi.doMock('@sentry/node', () => ({
  startSpan: mockStartSpan,
  getClient: mockGetClient,
  getActiveSpan: vi.fn(),
  getCurrentScope: vi.fn(),
  getIsolationScope: vi.fn(),
  getTraceData: vi.fn(),
}));

const { InvoiceFinalizationService } =
  await import('./invoice-finalization.service.js');

describe('InvoiceFinalizationService span', () => {
  const span = { setAttribute: vi.fn(), setAttributes: vi.fn() };

  const atpService = {
    calculateAtp: vi.fn(
      (stock: {
        quantity_on_hand: Prisma.Decimal | number;
        quantity_reserved: Prisma.Decimal | number;
      }) => ({
        quantityAvailable: new Prisma.Decimal(stock.quantity_on_hand).sub(
          stock.quantity_reserved,
        ),
      }),
    ),
    deductOnHandForSale: vi.fn(),
  } as unknown as AtpService;

  const stockMoveService = {
    moveWithinSite: vi.fn(),
  } as unknown as StockMoveService;
  const snapshotCommit = {
    prepareV2Snapshot: vi.fn(async () => ({
      snapshot: { schema_version: 2 },
      ownership: { siteId: 'site-1', legalEntityId: 'le-1' },
      dueDate: new Date(),
      supplyFrom: new Date(),
      supplyTo: new Date(),
    })),
    persistV2Snapshot: vi.fn(async () => undefined),
    lockCommitmentContext: vi.fn(async () => ({})),
    lockInvoiceRow: vi.fn(async () => undefined),
  } as unknown as InvoiceSnapshotCommitService;

  const tx = {
    $queryRaw: vi.fn(async () => []),
    ...invoiceNumberTableMocks(),
    financeSettings: { updateMany: vi.fn() },
    invoiceSequence: { upsert: vi.fn(async () => ({ current: 1 })) },
    inventoryStock: {
      findMany: vi.fn(async () => []),
      updateMany: vi.fn(),
      findFirst: vi.fn(),
    },
    inventoryTransaction: { createMany: vi.fn() },
    invoiceDownPayment: { findMany: vi.fn(async () => []) },
    invoice: {
      count: vi.fn(async () => 0),
      updateMany: asyncMock(),
      findFirst: asyncMock(),
    },
    salesOrder: {
      findFirst: asyncMock(),
      findMany: vi.fn(async () => []),
      updateMany: asyncMock(),
    },
    salesOrderItem: {
      findMany: vi.fn(async () => []),
      updateMany: vi.fn(),
    },
    salesOrderItemReservation: {
      findMany: vi.fn(async () => []),
    },
    salesOrderItemPick: {
      findMany: vi.fn(async () => []),
      updateMany: vi.fn(),
    },
  };

  const draftInvoice = {
    id: 'inv-1',
    sales_order_id: 'so-1',
    status: InvoiceStatus.DRAFT,
    items: [],
  };

  beforeEach(() => {
    mockStartSpan.mockReset();
    mockGetClient.mockReset();
    mockGetClient.mockReturnValue({});
    span.setAttribute.mockReset();
    span.setAttributes.mockReset();
    mockStartSpan.mockImplementation((_options, callback) =>
      (callback as (s: unknown) => unknown)(span),
    );
    tx.invoice.findFirst.mockReset();
    tx.invoice.updateMany.mockReset();
    tx.salesOrder.findFirst.mockReset();
    tx.salesOrder.updateMany.mockReset();
    tx.invoice.updateMany.mockResolvedValue({ count: 1 });
    tx.salesOrder.updateMany.mockResolvedValue({ count: 1 });
    tx.salesOrder.findFirst.mockResolvedValue({
      status: SalesOrderStatus.COMPLETED,
    });
  });

  const inventoryValuationService = {
    lockForCostDecision: vi.fn(async () => undefined),
    prepareAndLockBatch: vi.fn(async () => ({
      stampedCostBasisByIndex: [],
      commit: vi.fn(async () => undefined),
    })),
  } as never;

  it('runs under invoice.finalize with only the invoice id, and records the finalized outcome', async () => {
    tx.invoice.findFirst
      .mockResolvedValueOnce({
        ...draftInvoice,
        customer: { id: 'customer-1' },
        vehicle: null,
      })
      .mockResolvedValueOnce({
        id: 'inv-1',
        status: InvoiceStatus.FINALIZED,
        items: [],
        customer: { id: 'customer-1' },
      });
    const service = new InvoiceFinalizationService(
      atpService,
      snapshotCommit,
      inventoryValuationService,
      stockMoveService,
      { recordTenantMutation: vi.fn() } as never,
    );

    await service.finalizeInTransaction(
      tx as never,
      'tenant-1',
      draftInvoice as never,
    );

    expect(mockStartSpan).toHaveBeenCalledWith(
      {
        name: 'Finalize invoice',
        op: 'invoice.finalize',
        attributes: { invoiceId: 'inv-1' },
      },
      expect.any(Function),
    );
    expect(span.setAttribute).toHaveBeenCalledWith(
      'step',
      'transition_sales_order',
    );
    expect(span.setAttribute).toHaveBeenCalledWith('outcome', 'finalized');
  });

  it('records a 4xx business rejection as rejected and rethrows it', async () => {
    const service = new InvoiceFinalizationService(
      atpService,
      snapshotCommit,
      inventoryValuationService,
      stockMoveService,
      { recordTenantMutation: vi.fn() } as never,
    );

    await expect(
      service.finalizeInTransaction(tx as never, 'tenant-1', {
        ...draftInvoice,
        sales_order_id: null,
      } as never),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(span.setAttribute).toHaveBeenCalledWith('outcome', 'rejected');
  });

  it('records a database failure as failed at the step that broke', async () => {
    tx.invoice.findFirst.mockRejectedValueOnce(new Error('connection lost'));
    const service = new InvoiceFinalizationService(
      atpService,
      snapshotCommit,
      inventoryValuationService,
      stockMoveService,
      { recordTenantMutation: vi.fn() } as never,
    );

    await expect(
      service.finalizeInTransaction(
        tx as never,
        'tenant-1',
        draftInvoice as never,
      ),
    ).rejects.toThrow('connection lost');

    expect(span.setAttribute).toHaveBeenCalledWith('step', 'load_invoice');
    expect(span.setAttribute).toHaveBeenCalledWith('outcome', 'failed');
  });
});
