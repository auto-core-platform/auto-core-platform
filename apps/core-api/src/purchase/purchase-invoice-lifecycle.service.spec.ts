import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, PurchaseInvoiceStatus } from '@prisma/client';
import { PurchaseInvoiceLifecycleService } from './purchase-invoice-lifecycle.service.js';

describe('PurchaseInvoiceLifecycleService', () => {
  let service: PurchaseInvoiceLifecycleService;
  let mockPrisma: any;

  beforeEach(() => {
    mockPrisma = {
      $transaction: jest.fn().mockImplementation((cb: (tx: any) => any) => cb(mockPrisma)),
      purchaseInvoice: {
        findFirst: jest.fn(),
        findFirstOrThrow: jest.fn().mockResolvedValue({
          invoice_date: new Date('2026-12-02T00:00:00.000Z'),
        }),
        updateMany: jest.fn(),
        deleteMany: jest.fn(),
      },
      purchaseInvoicePayment: { count: jest.fn() },
      purchaseInvoiceLine: {
        count: jest.fn(),
        findFirst: jest.fn(),
        findMany: jest.fn(),
        deleteMany: jest.fn(),
      },
      purchaseOrderItem: {
        updateMany: jest.fn(),
      },
      $queryRaw: jest.fn().mockResolvedValue([]),
      legalEntity: { findFirst: jest.fn().mockResolvedValue({ id: 'le-1' }) },
      legalEntityFinanceSettings: {
        findFirst: jest.fn().mockResolvedValue({ lock_date: null }),
      },
      purchaseInvoiceSequence: {
        upsert: jest.fn().mockResolvedValue({ current: 1 }),
      },
    };

    service = new PurchaseInvoiceLifecycleService(mockPrisma);
  });

  describe('post', () => {
    it('should throw NotFoundException if invoice does not exist', async () => {
      mockPrisma.purchaseInvoice.findFirst.mockResolvedValue(null);

      await expect(service.post('t-1', 'inv-1')).rejects.toThrow(NotFoundException);
    });

    it('should throw BadRequestException if invoice is not in DRAFT status', async () => {
      mockPrisma.purchaseInvoice.findFirst.mockResolvedValue({
        id: 'inv-1',
        status: PurchaseInvoiceStatus.POSTED,
      });

      await expect(service.post('t-1', 'inv-1')).rejects.toThrow(
        'Only DRAFT invoices can be posted',
      );
    });

    it('should throw BadRequestException if invoice has no lines', async () => {
      mockPrisma.purchaseInvoice.findFirst.mockResolvedValue({
        id: 'inv-1',
        status: PurchaseInvoiceStatus.DRAFT,
        invoice_date: new Date('2026-11-10T00:00:00.000Z'),
      });
      mockPrisma.purchaseInvoiceLine.count.mockResolvedValue(0);

      await expect(service.post('t-1', 'inv-1')).rejects.toThrow(
        'Cannot post an invoice without lines',
      );
    });

    it.each(['-36.00', '0.00'])(
      'rejects posting a bill with total %s (AUT-2571)',
      async (total) => {
        mockPrisma.purchaseInvoice.findFirst.mockResolvedValue({
          id: 'inv-1',
          status: PurchaseInvoiceStatus.DRAFT,
          total_amount: new Prisma.Decimal(total),
        });
        mockPrisma.purchaseInvoiceLine.count.mockResolvedValue(2);

        await expect(service.post('t-1', 'inv-1')).rejects.toMatchObject({
          response: { code: 'PURCHASE_INVOICE_TOTAL_NOT_POSITIVE' },
        });
        expect(mockPrisma.purchaseInvoice.updateMany).not.toHaveBeenCalled();
      },
    );

    it('should throw BadRequestException if status update fails due to race condition', async () => {
      mockPrisma.purchaseInvoice.findFirst.mockResolvedValue({
        id: 'inv-1',
        status: PurchaseInvoiceStatus.DRAFT,
        invoice_date: new Date('2026-11-10T00:00:00.000Z'),
        total_amount: new Prisma.Decimal('10.00'),
      });
      mockPrisma.purchaseInvoiceLine.count.mockResolvedValue(2);
      mockPrisma.purchaseInvoice.updateMany.mockResolvedValue({ count: 0 });

      await expect(service.post('t-1', 'inv-1')).rejects.toThrow(
        'Failed to post: Invoice is no longer in DRAFT status',
      );
    });

    it('should successfully post invoice when status is DRAFT and lines exist', async () => {
      mockPrisma.purchaseInvoice.findFirst.mockResolvedValue({
        id: 'inv-1',
        status: PurchaseInvoiceStatus.DRAFT,
        invoice_date: new Date('2026-11-10T00:00:00.000Z'),
        total_amount: new Prisma.Decimal('10.00'),
      });
      mockPrisma.purchaseInvoiceLine.count.mockResolvedValue(2);
      mockPrisma.purchaseInvoice.updateMany.mockResolvedValue({ count: 1 });
      mockPrisma.purchaseInvoiceSequence.upsert.mockResolvedValue({ current: 7 });

      const result = await service.post('t-1', 'inv-1');
      expect(result).toEqual({ success: true });
      const year = new Date().getUTCFullYear();
      expect(mockPrisma.purchaseInvoice.updateMany).toHaveBeenCalledWith({
        where: { id: 'inv-1', tenant_id: 't-1', status: PurchaseInvoiceStatus.DRAFT },
        data: {
          status: PurchaseInvoiceStatus.POSTED,
          invoice_number: expect.stringMatching(
            new RegExp(`^ER-(${year}|${year + 1})-0007$`),
          ),
        },
      });
      expect(mockPrisma.purchaseInvoiceSequence.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          update: { current: { increment: 1 } },
        }),
      );
    });

    it('keeps an already assigned internal number and does not consume the sequence', async () => {
      mockPrisma.purchaseInvoice.findFirst.mockResolvedValue({
        id: 'inv-1',
        status: PurchaseInvoiceStatus.DRAFT,
        invoice_date: new Date('2026-11-10T00:00:00.000Z'),
        total_amount: new Prisma.Decimal('10.00'),
        invoice_number: 'ER-2026-0001',
      });
      mockPrisma.purchaseInvoiceLine.count.mockResolvedValue(1);
      mockPrisma.purchaseInvoice.updateMany.mockResolvedValue({ count: 1 });

      await service.post('t-1', 'inv-1');

      expect(mockPrisma.purchaseInvoiceSequence.upsert).not.toHaveBeenCalled();
      expect(mockPrisma.purchaseInvoice.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: {
            status: PurchaseInvoiceStatus.POSTED,
            invoice_number: 'ER-2026-0001',
          },
        }),
      );
    });
  });

  describe('post: document total (AUT-1534)', () => {
    const draft = (documentTotal: string | null) => ({
      id: 'inv-1',
      status: PurchaseInvoiceStatus.DRAFT,
      total_amount: new Prisma.Decimal('133.20'),
      document_total:
        documentTotal === null ? null : new Prisma.Decimal(documentTotal),
    });

    beforeEach(() => {
      mockPrisma.purchaseInvoiceLine.count.mockResolvedValue(1);
      mockPrisma.purchaseInvoice.updateMany.mockResolvedValue({ count: 1 });
    });

    it('rejects a differing document total without acknowledgement', async () => {
      mockPrisma.purchaseInvoice.findFirst.mockResolvedValue(draft('140.00'));

      const error: unknown = await service
        .post('t-1', 'inv-1')
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).getResponse()).toMatchObject({
        code: 'PURCHASE_INVOICE_TOTAL_MISMATCH',
      });
      expect(mockPrisma.purchaseInvoice.findFirst).toHaveBeenCalledWith({
        where: { id: 'inv-1', tenant_id: 't-1' },
      });
      expect(mockPrisma.purchaseInvoice.updateMany).not.toHaveBeenCalled();
    });

    it.each([
      ['differs but is acknowledged', '140.00', true],
      ['matches', '133.20', false],
      ['was not entered', null, false],
    ])('posts when the document total %s', async (_name, documentTotal, ack) => {
      mockPrisma.purchaseInvoice.findFirst.mockResolvedValue(
        draft(documentTotal),
      );

      await expect(service.post('t-1', 'inv-1', ack)).resolves.toEqual({
        success: true,
      });
    });
  });

  describe('remove', () => {
    it('should throw BadRequestException if invoice is not locked in DRAFT status', async () => {
      mockPrisma.purchaseInvoice.updateMany.mockResolvedValue({ count: 0 });

      await expect(service.remove('t-1', 'inv-1')).rejects.toThrow(
        'Invoice not found or no longer in DRAFT status',
      );
    });

    it('should rollback PO quantities and delete invoice atomically', async () => {
      mockPrisma.purchaseInvoice.updateMany.mockResolvedValue({ count: 1 });
      mockPrisma.purchaseInvoice.findFirst.mockResolvedValue({
        id: 'inv-1',
        lines: [
          { purchase_order_item_id: 'poi-1', quantity: 5 },
          { purchase_order_item_id: null, quantity: 2 },
        ],
      });
      mockPrisma.purchaseInvoice.deleteMany.mockResolvedValue({ count: 1 });

      const result = await service.remove('t-1', 'inv-1');
      expect(result).toEqual({ success: true });
      expect(mockPrisma.purchaseOrderItem.updateMany).toHaveBeenCalledWith({
        where: { id: 'poi-1', tenant_id: 't-1' },
        data: { quantity_invoiced: { decrement: 5 } },
      });
      expect(mockPrisma.purchaseInvoice.deleteMany).toHaveBeenCalledWith({
        where: { id: 'inv-1', tenant_id: 't-1', status: PurchaseInvoiceStatus.DRAFT },
      });
    });
  });

  describe('removeLine', () => {
    it('should throw NotFoundException if line is not found or does not belong to invoice', async () => {
      mockPrisma.purchaseInvoice.updateMany.mockResolvedValue({ count: 1 });
      mockPrisma.purchaseInvoiceLine.findFirst.mockResolvedValue(null);

      await expect(service.removeLine('t-1', 'inv-1', 'line-1')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('should decrement PO item, delete line, and update total amount', async () => {
      mockPrisma.purchaseInvoice.updateMany.mockResolvedValue({ count: 1 });
      mockPrisma.purchaseInvoiceLine.findFirst.mockResolvedValue({
        id: 'line-1',
        purchase_invoice_id: 'inv-1',
        purchase_order_item_id: 'poi-1',
        quantity: 3,
      });
      mockPrisma.purchaseOrderItem.updateMany.mockResolvedValue({ count: 1 });
      mockPrisma.purchaseInvoiceLine.deleteMany.mockResolvedValue({ count: 1 });
      mockPrisma.purchaseInvoiceLine.findMany.mockResolvedValue([
        { id: 'line-2', line_total: new Prisma.Decimal('0.35') },
        { id: 'line-3', line_total: new Prisma.Decimal('0.35') },
        { id: 'line-4', line_total: new Prisma.Decimal('0.35') },
      ]);

      const result = await service.removeLine('t-1', 'inv-1', 'line-1');
      expect(result).toEqual({ success: true });
      expect(mockPrisma.purchaseOrderItem.updateMany).toHaveBeenCalledWith({
        where: { id: 'poi-1', tenant_id: 't-1' },
        data: { quantity_invoiced: { decrement: 3 } },
      });
      expect(mockPrisma.purchaseInvoice.updateMany).toHaveBeenCalledWith({
        where: { id: 'inv-1', tenant_id: 't-1', status: PurchaseInvoiceStatus.DRAFT },
        data: { total_amount: new Prisma.Decimal('1.05') },
      });
    });
  });

  describe('fiscal lock (AUT-2878)', () => {
    const lockDate = new Date('2026-11-30T00:00:00.000Z');

    it('post: 422 FISCAL_PERIOD_LOCKED with lock day for a bill dated in the locked month', async () => {
      mockPrisma.legalEntityFinanceSettings.findFirst.mockResolvedValue({ lock_date: lockDate });
      mockPrisma.purchaseInvoice.findFirst.mockResolvedValue({
        id: 'inv-1',
        status: PurchaseInvoiceStatus.DRAFT,
        invoice_date: new Date('2026-11-14T00:00:00.000Z'),
        total_amount: new Prisma.Decimal('10.00'),
      });

      await expect(service.post('t-1', 'inv-1')).rejects.toMatchObject({
        response: { code: 'FISCAL_PERIOD_LOCKED', lockDay: '2026-11-30' },
      });
      expect(mockPrisma.purchaseInvoice.updateMany).not.toHaveBeenCalled();
      expect(mockPrisma.legalEntityFinanceSettings.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({ where: { tenant_id: 't-1', legal_entity_id: 'le-1' } }),
      );
    });

    it('post: allowed for a bill dated after the lock date', async () => {
      mockPrisma.legalEntityFinanceSettings.findFirst.mockResolvedValue({ lock_date: lockDate });
      mockPrisma.purchaseInvoice.findFirst.mockResolvedValue({
        id: 'inv-1',
        status: PurchaseInvoiceStatus.DRAFT,
        invoice_date: new Date('2026-12-01T00:00:00.000Z'),
        total_amount: new Prisma.Decimal('10.00'),
      });
      mockPrisma.purchaseInvoiceLine.count.mockResolvedValue(1);
      mockPrisma.purchaseInvoice.updateMany.mockResolvedValue({ count: 1 });

      await expect(service.post('t-1', 'inv-1')).resolves.toEqual({ success: true });
    });

    it('cancel: 422 FISCAL_PERIOD_LOCKED for an exported bill in the locked month, nothing released', async () => {
      mockPrisma.legalEntityFinanceSettings.findFirst.mockResolvedValue({ lock_date: lockDate });
      mockPrisma.purchaseInvoice.updateMany.mockResolvedValue({ count: 1 });
      mockPrisma.purchaseInvoice.findFirstOrThrow.mockResolvedValue({
        invoice_date: new Date('2026-11-10T00:00:00.000Z'),
      });

      await expect(service.cancel('t-1', 'u-1', 'inv-1', 'x')).rejects.toMatchObject({
        response: { code: 'FISCAL_PERIOD_LOCKED', lockDay: '2026-11-30' },
      });
      expect(mockPrisma.purchaseOrderItem.updateMany).not.toHaveBeenCalled();
    });

    it('post: uses the lock of the entity owning the bill site, not the primary one', async () => {
      mockPrisma.legalEntityFinanceSettings.findFirst.mockImplementation(
        async ({ where }: { where: { legal_entity_id: string } }) => ({
          lock_date: where.legal_entity_id === 'le-b' ? lockDate : null,
        }),
      );
      mockPrisma.purchaseInvoice.findFirst.mockResolvedValue({
        id: 'inv-1',
        status: PurchaseInvoiceStatus.DRAFT,
        invoice_date: new Date('2026-11-14T00:00:00.000Z'),
        total_amount: new Prisma.Decimal('10.00'),
      });
      mockPrisma.purchaseInvoiceLine.findMany.mockResolvedValue([
        { purchase_order_item: { purchase_order: { site: { legal_entity_id: 'le-b' } } } },
      ]);

      await expect(service.post('t-1', 'inv-1')).rejects.toMatchObject({
        response: { code: 'FISCAL_PERIOD_LOCKED' },
      });
      expect(mockPrisma.legalEntity.findFirst).not.toHaveBeenCalled();
    });

    it('post: an open entity of the bill is not blocked by a locked primary entity', async () => {
      mockPrisma.legalEntityFinanceSettings.findFirst.mockImplementation(
        async ({ where }: { where: { legal_entity_id: string } }) => ({
          lock_date: where.legal_entity_id === 'le-1' ? lockDate : null,
        }),
      );
      mockPrisma.purchaseInvoice.findFirst.mockResolvedValue({
        id: 'inv-1',
        status: PurchaseInvoiceStatus.DRAFT,
        invoice_date: new Date('2026-11-14T00:00:00.000Z'),
        total_amount: new Prisma.Decimal('10.00'),
      });
      mockPrisma.purchaseInvoiceLine.findMany.mockResolvedValue([
        { purchase_order_item: { purchase_order: { site: { legal_entity_id: 'le-b' } } } },
      ]);
      mockPrisma.purchaseInvoiceLine.count.mockResolvedValue(1);
      mockPrisma.purchaseInvoice.updateMany.mockResolvedValue({ count: 1 });

      await expect(service.post('t-1', 'inv-1')).resolves.toEqual({ success: true });
    });

    it('post: a bill spanning two entities must be open in both', async () => {
      mockPrisma.legalEntityFinanceSettings.findFirst.mockImplementation(
        async ({ where }: { where: { legal_entity_id: string } }) => ({
          lock_date: where.legal_entity_id === 'le-b' ? lockDate : null,
        }),
      );
      mockPrisma.purchaseInvoice.findFirst.mockResolvedValue({
        id: 'inv-1',
        status: PurchaseInvoiceStatus.DRAFT,
        invoice_date: new Date('2026-11-14T00:00:00.000Z'),
        total_amount: new Prisma.Decimal('10.00'),
      });
      mockPrisma.purchaseInvoiceLine.findMany.mockResolvedValue([
        { purchase_order_item: { purchase_order: { site: { legal_entity_id: 'le-a' } } } },
        { purchase_order_item: { purchase_order: { site: { legal_entity_id: 'le-b' } } } },
      ]);

      await expect(service.post('t-1', 'inv-1')).rejects.toMatchObject({
        response: { code: 'FISCAL_PERIOD_LOCKED' },
      });
    });

    it('cancel: allowed when the bill is dated after the lock date', async () => {
      mockPrisma.legalEntityFinanceSettings.findFirst.mockResolvedValue({ lock_date: lockDate });
      mockPrisma.purchaseInvoice.updateMany.mockResolvedValue({ count: 1 });
      mockPrisma.purchaseInvoice.findFirstOrThrow.mockResolvedValue({
        invoice_date: new Date('2026-12-02T00:00:00.000Z'),
      });
      mockPrisma.purchaseInvoicePayment.count.mockResolvedValue(0);
      mockPrisma.purchaseInvoiceLine.findMany.mockResolvedValue([]);

      await expect(service.cancel('t-1', 'u-1', 'inv-1', 'x')).resolves.toBeUndefined();
    });
  });

  describe('cancel (AUT-1539)', () => {
    const now = new Date('2026-12-09T10:00:00.000Z');

    it('cancels a posted bill with reason, user and time and releases the order quantities', async () => {
      mockPrisma.purchaseInvoice.updateMany.mockResolvedValue({ count: 1 });
      mockPrisma.purchaseInvoicePayment.count.mockResolvedValue(0);
      mockPrisma.purchaseInvoiceLine.findMany.mockResolvedValue([
        { purchase_order_item_id: 'poi-1', quantity: 4 },
        { purchase_order_item_id: null, quantity: 1 },
      ]);

      await service.cancel('t-1', 'u-1', 'inv-1', '  Zahlendreher  ', now);

      expect(mockPrisma.purchaseOrderItem.updateMany).toHaveBeenCalledTimes(1);
      expect(mockPrisma.purchaseOrderItem.updateMany).toHaveBeenCalledWith({
        where: { id: 'poi-1', tenant_id: 't-1' },
        data: { quantity_invoiced: { decrement: 4 } },
      });
      expect(mockPrisma.purchaseInvoice.updateMany).toHaveBeenLastCalledWith({
        where: { id: 'inv-1', tenant_id: 't-1', status: PurchaseInvoiceStatus.POSTED },
        data: {
          status: PurchaseInvoiceStatus.CANCELLED,
          cancelled_at: now,
          cancelled_by_user_id: 'u-1',
          cancel_reason: 'Zahlendreher',
        },
      });
    });

    it('rejects a blank reason before touching the bill', async () => {
      await expect(service.cancel('t-1', 'u-1', 'inv-1', '   ')).rejects.toMatchObject({
        response: { code: 'PURCHASE_INVOICE_CANCEL_REASON_REQUIRED' },
      });
      expect(mockPrisma.$transaction).not.toHaveBeenCalled();
    });

    it('404 when the bill is not in this tenant', async () => {
      mockPrisma.purchaseInvoice.updateMany.mockResolvedValue({ count: 0 });
      mockPrisma.purchaseInvoice.findFirst.mockResolvedValue(null);

      await expect(service.cancel('t-1', 'u-1', 'foreign', 'x')).rejects.toThrow(NotFoundException);
      expect(mockPrisma.purchaseInvoice.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: expect.objectContaining({ tenant_id: 't-1' }) }),
      );
    });

    it('rejects drafts, paid and already cancelled bills with NOT_CANCELLABLE', async () => {
      mockPrisma.purchaseInvoice.updateMany.mockResolvedValue({ count: 0 });
      mockPrisma.purchaseInvoice.findFirst.mockResolvedValue({ id: 'inv-1' });

      await expect(service.cancel('t-1', 'u-1', 'inv-1', 'x')).rejects.toMatchObject({
        response: { code: 'PURCHASE_INVOICE_NOT_CANCELLABLE' },
      });
      expect(mockPrisma.purchaseOrderItem.updateMany).not.toHaveBeenCalled();
    });

    it('rejects a bill with active payments with HAS_PAYMENTS', async () => {
      mockPrisma.purchaseInvoice.updateMany.mockResolvedValue({ count: 1 });
      mockPrisma.purchaseInvoicePayment.count.mockResolvedValue(1);

      await expect(service.cancel('t-1', 'u-1', 'inv-1', 'x')).rejects.toMatchObject({
        response: { code: 'PURCHASE_INVOICE_HAS_PAYMENTS' },
      });
      expect(mockPrisma.purchaseOrderItem.updateMany).not.toHaveBeenCalled();
    });
  });
});
